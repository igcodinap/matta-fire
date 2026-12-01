package main

import (
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// =============================================================================
// Recent repeated heat: the live rule for heat sources the research list lacks
// =============================================================================
//
// The known-sources list stops in June 2024, and new mines or plants keep
// appearing. So the app also counts, for each ~1 km cell, on how many of the
// last 10 days VIIRS saw heat there. Calibrated on the research archive (Suomi
// NPP + NOAA-20, 2012-2024): heat on 6 or more of 10 days happened in only 0.6%
// of ordinary cells (395 of 69,265; almost all vegetation, probably long fires or
// repeated burns), while known-source cells reach it on about 4 in 10 of their
// detection days. Because real fires can do it too, this only marks the
// detection; it changes no colours, counts or alerts.

const (
	recentHeatWindowDays = 10
	recentHeatMinDays    = 6
	recentHeatRefresh    = 6 * time.Hour
	firmsMaxDayRange     = 5 // the FIRMS area API serves at most 5 days per request
)

// The calibration used Suomi NPP and NOAA-20 only, so the count uses the same two.
var recentHeatSources = []string{"VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT"}

var recentHeatSatellites = map[string]bool{"VIIRS Suomi NPP": true, "VIIRS NOAA-20": true}

type RecentHeat struct {
	mu        sync.RWMutex
	days      map[string]map[string]struct{} // grid cell -> set of UTC acq_date
	updatedAt time.Time
}

var recentHeat = &RecentHeat{}

type heatRow struct {
	lat, lon float64
	date     string
}

var fetchHeatRowsFunc = fetchHeatRows

// refreshRecentHeat downloads the last recentHeatWindowDays of VIIRS detections
// over Chile and replaces the per-cell day counts. On error it keeps the old ones.
func refreshRecentHeat(ctx context.Context, now time.Time) error {
	apiKey := strings.TrimSpace(os.Getenv("NASA_FIRMS_API_KEY"))
	if apiKey == "" {
		return fmt.Errorf("NASA_FIRMS_API_KEY not set")
	}
	start := now.UTC().AddDate(0, 0, -(recentHeatWindowDays - 1))
	days := make(map[string]map[string]struct{})
	for _, source := range recentHeatSources {
		for offset := 0; offset < recentHeatWindowDays; offset += firmsMaxDayRange {
			date := start.AddDate(0, 0, offset).Format("2006-01-02")
			var rows []heatRow
			var err error
			for _, server := range []string{"https://firms.modaps.eosdis.nasa.gov", "https://firms2.modaps.eosdis.nasa.gov"} {
				url := fmt.Sprintf("%s/api/area/csv/%s/%s/%f,%f,%f,%f/%d/%s",
					server, apiKey, source, ChileWest, ChileSouth, ChileEast, ChileNorth, firmsMaxDayRange, date)
				if rows, err = fetchHeatRowsFunc(ctx, url); err == nil {
					break
				}
			}
			if err != nil {
				return fmt.Errorf("%s from %s: %w", source, date, err)
			}
			for _, row := range rows {
				addHeatDay(days, GetGridID(row.lat, row.lon), row.date)
			}
		}
	}
	recentHeat.mu.Lock()
	recentHeat.days = days
	recentHeat.updatedAt = now
	recentHeat.mu.Unlock()
	return nil
}

func addHeatDay(days map[string]map[string]struct{}, cell, date string) {
	if days[cell] == nil {
		days[cell] = make(map[string]struct{})
	}
	days[cell][date] = struct{}{}
}

// Tag sets RecentHeatDays on detections whose cell had VIIRS heat on at least
// recentHeatMinDays of the last recentHeatWindowDays. Cells already on the
// known-sources list are skipped: they carry their own label. The live features
// are counted too, so a cell does not wait for the next 6-hourly download.
func (r *RecentHeat) Tag(features []Feature, now time.Time) {
	oldest := now.UTC().AddDate(0, 0, -(recentHeatWindowDays - 1)).Format("2006-01-02")
	live := make(map[string]map[string]struct{})
	for _, f := range features {
		if recentHeatSatellites[f.Properties.Satellite] {
			addHeatDay(live, GetGridID(f.Properties.Latitude, f.Properties.Longitude), f.Properties.AcqDate)
		}
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	for i := range features {
		p := &features[i].Properties
		p.RecentHeatDays = 0
		if p.KnownSource != "" {
			continue
		}
		cell := GetGridID(p.Latitude, p.Longitude)
		count := 0
		seen := make(map[string]struct{})
		for _, set := range []map[string]struct{}{r.days[cell], live[cell]} {
			for date := range set {
				if _, dup := seen[date]; dup || date < oldest {
					continue
				}
				seen[date] = struct{}{}
				count++
			}
		}
		if count >= recentHeatMinDays {
			p.RecentHeatDays = count
		}
	}
}

func fetchHeatRows(ctx context.Context, url string) ([]heatRow, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return parseHeatRows(resp.Body)
}

// parseHeatRows reads latitude, longitude and acq_date from a FIRMS CSV. FIRMS
// answers some errors with HTTP 200 and a plain-text message, so a missing
// header column is an error.
func parseHeatRows(body io.Reader) ([]heatRow, error) {
	reader := csv.NewReader(body)
	header, err := reader.Read()
	if err != nil {
		return nil, fmt.Errorf("empty response: %w", err)
	}
	col := make(map[string]int)
	for i, name := range header {
		col[strings.TrimSpace(name)] = i
	}
	for _, name := range []string{"latitude", "longitude", "acq_date"} {
		if _, ok := col[name]; !ok {
			return nil, fmt.Errorf("unexpected FIRMS response: %.80s", strings.Join(header, ","))
		}
	}
	var rows []heatRow
	for {
		record, err := reader.Read()
		if err == io.EOF {
			return rows, nil
		}
		if err != nil {
			return nil, err
		}
		lat, latErr := strconv.ParseFloat(record[col["latitude"]], 64)
		lon, lonErr := strconv.ParseFloat(record[col["longitude"]], 64)
		date := record[col["acq_date"]]
		if latErr != nil || lonErr != nil || len(date) != len("2006-01-02") {
			continue
		}
		rows = append(rows, heatRow{lat: lat, lon: lon, date: date})
	}
}

func startRecentHeatWorker(ctx context.Context) {
	refresh := func() {
		if err := refreshRecentHeat(ctx, time.Now()); err != nil {
			log.Printf("Recent heat refresh failed (keeping previous counts): %v", err)
			return
		}
		recentHeat.mu.RLock()
		log.Printf("Recent heat: %d cells with VIIRS heat in the last %d days", len(recentHeat.days), recentHeatWindowDays)
		recentHeat.mu.RUnlock()
	}
	refresh()
	ticker := time.NewTicker(recentHeatRefresh)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			refresh()
		}
	}
}
