package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
	"github.com/gorilla/websocket"
	"github.com/joho/godotenv"
)

// Chilean timezone for user-facing timestamps
var chileTZ = func() *time.Location {
	loc, err := time.LoadLocation("America/Santiago")
	if err != nil {
		log.Printf("Warning: could not load America/Santiago timezone, falling back to UTC: %v", err)
		return time.UTC
	}
	return loc
}()

// =============================================================================
// Thread-Safe In-Memory Cache
// =============================================================================

type FireCache struct {
	mu           sync.RWMutex
	data         FeatureCollection
	lastUpdated  time.Time
	nextRefresh  time.Time
	sourceCount  map[string]int
	sourceHealth map[string]SourceHealth
	lastError    string
	lastErrorAt  time.Time
}

var cache = &FireCache{
	data: FeatureCollection{
		Type:     "FeatureCollection",
		Features: []Feature{},
	},
	sourceCount: make(map[string]int),
}

func (c *FireCache) Get() (FeatureCollection, time.Time) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.data, c.lastUpdated
}

// Publish a new snapshot under the cache lock. A missing count means the
// request failed, even when we still have observations from an earlier poll.
func (c *FireCache) recordSources(counts map[string]int) {
	results := make(map[string]SourceHealth, len(SatelliteSources))
	for _, source := range SatelliteSources {
		result := SourceHealth{Status: "failed", LastSuccessAt: c.sourceHealth[source.Name].LastSuccessAt}
		if count, ok := counts[source.Name]; ok {
			at := c.lastUpdated.UTC()
			result.LastSuccessAt = &at
			result.Status = "ok"
			if count == 0 {
				result.Status = "empty"
			}
		}
		results[source.Name] = result
	}
	for _, feature := range c.data.Features {
		p := feature.Properties
		result, ok := results[p.Satellite]
		if ok && (result.LatestObservation == nil || p.Timestamp > result.LatestObservation.Unix()) {
			at := time.Unix(p.Timestamp, 0).UTC()
			result.LatestObservation = &at
			results[p.Satellite] = result
		}
	}
	c.sourceHealth = results
}

func (c *FireCache) Set(data FeatureCollection, counts map[string]int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.data = data
	c.lastUpdated = time.Now()
	c.nextRefresh = time.Now().Add(1 * time.Minute)
	c.sourceCount = counts
	c.recordSources(counts)
	c.lastError = ""
	c.lastErrorAt = time.Time{}
	if data.Metadata != nil && data.Metadata.Partial {
		c.lastError = fmt.Sprintf("%d FIRMS sources unavailable; retaining recent observations", len(SatelliteSources)-len(counts))
		c.lastErrorAt = c.lastUpdated
	}
}

func (c *FireCache) SetError(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err == nil {
		c.lastError = ""
		c.lastErrorAt = time.Time{}
		return
	}
	c.recordSources(nil)
	c.lastError = err.Error()
	c.lastErrorAt = time.Now()
	c.nextRefresh = time.Now().Add(1 * time.Minute)
}

// =============================================================================
// WebSocket Hub
// =============================================================================

var upgrader = websocket.Upgrader{CheckOrigin: allowedOrigin}

var fetchFromSourceFunc = fetchFromSource

// =============================================================================
// NASA FIRMS Data Fetcher
// =============================================================================

// Chile bounding box
const (
	ChileWest  = -75.6
	ChileSouth = -55.9
	ChileEast  = -66.4
	ChileNorth = -17.5
)

func fetchFIRMSData() error {
	apiKey := strings.TrimSpace(os.Getenv("NASA_FIRMS_API_KEY"))
	if apiKey == "" {
		err := fmt.Errorf("NASA_FIRMS_API_KEY not set")
		cache.SetError(err)
		return err
	}

	allFeatures := []Feature{}
	failedSources := 0
	sourceCounts := make(map[string]int)

	// Previous observations stand in for a source that fails this round
	oldData, _ := cache.Get()

	// FIRMS servers to try (primary and fallback)
	firmsServers := []string{
		"https://firms.modaps.eosdis.nasa.gov",
		"https://firms2.modaps.eosdis.nasa.gov",
	}

	// Fetch from all satellite sources
	for _, source := range SatelliteSources {
		var features []Feature
		var lastErr error

		// Try each server until one works
		for _, server := range firmsServers {
			url := fmt.Sprintf(
				"%s/api/area/csv/%s/%s/%f,%f,%f,%f/2",
				server, apiKey, source.ID, ChileWest, ChileSouth, ChileEast, ChileNorth,
			)

			log.Printf("Fetching %s data from %s...", source.Name, server)

			features, lastErr = fetchFromSourceFunc(url, source.Name)
			if lastErr == nil {
				break // Success, use this server
			}
			log.Printf("Server %s failed for %s: %v, trying next...", server, source.Name, lastErr)
		}

		if lastErr != nil {
			log.Printf("Warning: All servers failed for %s: %v", source.Name, lastErr)
			failedSources++
			for _, previous := range oldData.Features {
				if previous.Properties.Satellite == source.Name {
					allFeatures = append(allFeatures, previous)
				}
			}
			continue
		}

		sourceCounts[source.Name] = len(features)
		allFeatures = append(allFeatures, features...)
	}

	if len(sourceCounts) == 0 {
		err := fmt.Errorf("all FIRMS sources failed; preserving previous cache")
		cache.SetError(err)
		return err
	}

	allFeatures = retainedObservations(allFeatures, time.Now())
	fireHistory.Replace(allFeatures)
	for i := range allFeatures {
		applyHistory(&allFeatures[i], fireHistory)
	}
	recentHeat.Tag(allFeatures, time.Now())
	// Build metadata
	sources := make([]string, 0, len(sourceCounts))
	for s := range sourceCounts {
		sources = append(sources, s)
	}

	sourceNotice := "Las detecciones de incendios activos de NASA FIRMS son observaciones satelitales y pueden estar retrasadas o incluir falsos positivos."
	officialNotice := "Matta Fire es informativo y no reemplaza a CONAF, SENAPRED, Bomberos ni las instrucciones de las autoridades locales."

	collection := FeatureCollection{
		Type:     "FeatureCollection",
		Features: allFeatures,
		Metadata: &Metadata{
			TotalCount:             len(allFeatures),
			Sources:                sources,
			LastUpdated:            time.Now(),
			BoundingBox:            []float64{ChileWest, ChileSouth, ChileEast, ChileNorth},
			FetchedAt:              time.Now().UTC(),
			RefreshIntervalSeconds: 60,
			SourceNotice:           sourceNotice,
			OfficialNotice:         officialNotice,
			Partial:                failedSources > 0,
			AvailableDays:          2,
			LatestObservation:      latestObservation(allFeatures),
		},
	}

	cache.Set(collection, sourceCounts)

	// Broadcast update to WebSocket clients
	hub.BroadcastUpdate(collection)

	log.Printf("Successfully cached %d fire points from %d sources", len(allFeatures), len(sourceCounts))
	return nil
}

func fetchFromSource(url, sourceName string) ([]Feature, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return nil, fmt.Errorf("FIRMS request failed")
	}
	defer resp.Body.Close()

	// Read body for logging/debugging
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read response body: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("FIRMS returned status %d", resp.StatusCode)
	}

	// Check for API errors in response body
	bodyStr := string(body)
	if strings.Contains(bodyStr, "Invalid MAP_KEY") {
		return nil, fmt.Errorf("invalid API key - check NASA_FIRMS_API_KEY environment variable")
	}
	if strings.Contains(bodyStr, "Invalid API call") {
		return nil, fmt.Errorf("invalid API call format")
	}

	// Parse CSV from body bytes
	return parseCSV(strings.NewReader(bodyStr), sourceName)
}

func parseCSV(r io.Reader, sourceName string) ([]Feature, error) {
	reader := csv.NewReader(r)

	header, err := reader.Read()
	if err != nil {
		return nil, fmt.Errorf("failed to read CSV header: %w", err)
	}

	colIndex := make(map[string]int)
	for i, col := range header {
		colIndex[strings.ToLower(strings.TrimSpace(col))] = i
	}

	for _, required := range []string{"latitude", "longitude", "frp", "acq_date", "acq_time"} {
		if _, ok := colIndex[required]; !ok {
			return nil, fmt.Errorf("FIRMS response missing required column %s", required)
		}
	}
	features := []Feature{}
	rowsSeen := 0

	for {
		record, err := reader.Read()
		if err == io.EOF {
			break
		}
		rowsSeen++
		if err != nil {
			continue
		}

		feature, err := parseRecord(record, colIndex, sourceName)
		if err != nil {
			continue
		}

		features = append(features, feature)
	}

	if rowsSeen > 0 && len(features) == 0 {
		return nil, fmt.Errorf("FIRMS response contained data rows but no valid observations")
	}
	return features, nil
}

func parseRecord(record []string, colIndex map[string]int, sourceName string) (Feature, error) {
	getString := func(name string) string {
		if idx, ok := colIndex[name]; ok && idx < len(record) {
			return strings.TrimSpace(record[idx])
		}
		return ""
	}

	numeric := make(map[string]float64)
	for _, field := range []string{"brightness", "bright_ti4", "bright_t31", "bright_ti5", "scan", "track"} {
		text := getString(field)
		if text == "" {
			continue
		}
		value, err := strconv.ParseFloat(text, 64)
		if err != nil || !finite(value) {
			return Feature{}, fmt.Errorf("invalid numeric field %s", field)
		}
		numeric[field] = value
	}
	brightnessField, thermalField := "bright_ti4", "bright_ti5"
	if getString(brightnessField) == "" {
		brightnessField = "brightness"
	}
	if getString(thermalField) == "" {
		thermalField = "bright_t31"
	}

	lat, latErr := parseCoordinateParam("latitude", getString("latitude"), -90, 90)
	lon, lonErr := parseCoordinateParam("longitude", getString("longitude"), -180, 180)
	if latErr != nil || lonErr != nil {
		return Feature{}, fmt.Errorf("invalid coordinates")
	}

	frp, frpErr := strconv.ParseFloat(getString("frp"), 64)
	if frpErr != nil {
		return Feature{}, fmt.Errorf("invalid fire radiative power")
	}
	acqDate := getString("acq_date")
	acqTime := getString("acq_time")

	// Calculate timestamp and observed time for time slider (UTC)
	timestamp, observedAt := parseFIRMSTime(acqDate, acqTime)
	if observedAt.IsZero() || !finite(frp) || frp < 0 {
		return Feature{}, fmt.Errorf("invalid observation")
	}

	// Determine intensity level
	intensity := "low"
	if frp >= 100 {
		intensity = "extreme"
	} else if frp >= 50 {
		intensity = "high"
	} else if frp >= 20 {
		intensity = "medium"
	}

	// Determine location
	region := determineRegion(lat, lon)
	regionName := determineRegionName(region)
	country := determineCountry(lat, lon, region)

	// Get wind data for this location from the grid
	windPoint, windDistance, windAvailable := windGrid.Nearest(lat, lon, time.Now())
	windSpeed, windDirection := windPoint.Speed, windPoint.Direction

	// Initial group values; the retained snapshot supplies final group statistics.
	fireRecord := &FireRecord{GridID: GetGridID(lat, lon), DetectionCount: 1, Severity: calculateSeverity(1, frp, 0), FirstSeen: observedAt, LastSeen: observedAt, MaxFRP: frp}

	feature := Feature{
		Type: "Feature",
		Geometry: Geometry{
			Type:        "Point",
			Coordinates: []float64{lon, lat},
		},
		Properties: Properties{
			Latitude:        lat,
			Longitude:       lon,
			Brightness:      numeric[brightnessField],
			Scan:            numeric["scan"],
			Track:           numeric["track"],
			AcqDate:         acqDate,
			AcqTime:         acqTime,
			Satellite:       sourceName,
			Instrument:      getString("instrument"),
			Confidence:      getString("confidence"),
			ConfidenceLevel: normalizeConfidence(getString("confidence")),
			Version:         getString("version"),
			BrightT31:       numeric[thermalField],
			FRP:             frp,
			DayNight:        getString("daynight"),
			Timestamp:       timestamp,
			ObservedAt:      observedAt,
			Region:          region,
			RegionName:      regionName,
			Country:         country,
			Intensity:       intensity,
			WindSpeed:       windSpeed,
			WindDirection:   windDirection,
			WindAvailable:   windAvailable,
			WindLocation:    windPoint.Name,
			WindDistanceKM:  windDistance,
			WindObservedAt:  windTime(windPoint, windAvailable),
			// Fire history data
			GridID:         fireRecord.GridID,
			DetectionCount: fireRecord.DetectionCount,
			Severity:       fireRecord.Severity,
			FirstSeen:      fireRecord.FirstSeen.In(chileTZ).Format("02-01 15:04"),
			Duration:       fireRecord.DurationString(),
			MaxFRP:         fireRecord.MaxFRP,
		},
	}
	tagKnownSource(&feature.Properties)
	return feature, nil
}

// parseFIRMSTime interprets FIRMS acq_date and acq_time as UTC and returns Unix timestamp and ObservedAt time.
func parseFIRMSTime(acqDate, acqTime string) (unix int64, observedAt time.Time) {
	// Normalize acqTime to 4 digits (pad with leading zeros if needed)
	// FIRMS can return "432" instead of "0432"
	timeStr := strings.TrimSpace(acqTime)
	if len(timeStr) == 0 || len(timeStr) > 4 {
		return 0, time.Time{}
	}
	for _, digit := range timeStr {
		if digit < '0' || digit > '9' {
			return 0, time.Time{}
		}
	}
	for len(timeStr) < 4 {
		timeStr = "0" + timeStr
	}

	if len(acqDate) < 10 || len(timeStr) < 4 {
		return 0, time.Time{}
	}

	hour, hourErr := strconv.Atoi(timeStr[:2])
	minute, minuteErr := strconv.Atoi(timeStr[2:4])
	if hourErr != nil || minuteErr != nil || hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return 0, time.Time{}
	}

	// Parse date in UTC explicitly
	t, err := time.Parse("2006-01-02", acqDate)
	if err != nil {
		return 0, time.Time{}
	}

	t = t.Add(time.Duration(hour)*time.Hour + time.Duration(minute)*time.Minute)
	observedAt = t.UTC()
	return observedAt.Unix(), observedAt
}

func determineRegion(lat, lon float64) string {
	for code, region := range ChileanRegions {
		if pointInPolygon(lon, lat, region.Polygon) {
			return code
		}
	}
	return "unknown"
}

func determineRegionName(regionCode string) string {
	if region, ok := ChileanRegions[regionCode]; ok {
		return region.Name
	}
	return ""
}

func determineCountry(lat, lon float64, regionCode string) string {
	if regionCode != "unknown" {
		return "Chile"
	}
	if isLikelyArgentina(lat, lon) {
		return "Argentina"
	}
	return "Fuera de Chile"
}

func isLikelyArgentina(lat, lon float64) bool {
	borderLon, ok := approximateChileArgentinaBorderLon(lat)
	if !ok {
		return false
	}
	return lon > borderLon
}

func approximateChileArgentinaBorderLon(lat float64) (float64, bool) {
	border := []struct {
		lat float64
		lon float64
	}{
		{-18.0, -69.0},
		{-22.0, -67.2},
		{-26.0, -68.6},
		{-30.0, -69.8},
		{-34.0, -70.0},
		{-38.0, -70.8},
		{-42.0, -71.5},
		{-46.0, -71.9},
		{-50.0, -72.3},
		{-52.0, -68.6},
		{-56.0, -68.6},
	}

	if lat > border[0].lat || lat < border[len(border)-1].lat {
		return 0, false
	}

	for i := 0; i < len(border)-1; i++ {
		north := border[i]
		south := border[i+1]
		if lat <= north.lat && lat >= south.lat {
			ratio := (lat - north.lat) / (south.lat - north.lat)
			return north.lon + ratio*(south.lon-north.lon), true
		}
	}

	return 0, false
}

func parseCoordinateParam(name, value string, min, max float64) (float64, error) {
	parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	if err != nil {
		return 0, fmt.Errorf("invalid %s", name)
	}
	if math.IsNaN(parsed) || math.IsInf(parsed, 0) {
		return 0, fmt.Errorf("invalid %s", name)
	}
	if parsed < min || parsed > max {
		return 0, fmt.Errorf("%s out of range", name)
	}
	return parsed, nil
}

// pointInPolygon checks if a point (x, y) is inside a polygon using ray casting algorithm
func pointInPolygon(x, y float64, polygon [][]float64) bool {
	n := len(polygon)
	if n < 3 {
		return false
	}

	inside := false
	for i, j := 0, n-1; i < n; j, i = i, i+1 {
		xi, yi := polygon[i][0], polygon[i][1]
		xj, yj := polygon[j][0], polygon[j][1]

		intersect := ((yi > y) != (yj > y)) &&
			(x < (xj-xi)*(y-yi)/(yj-yi)+xi)
		if intersect {
			inside = !inside
		}
	}

	return inside
}

// =============================================================================
// Filter Logic
// =============================================================================

func filterFeatures(features []Feature, input *FiresInput) []Feature {
	result := []Feature{}
	cutoff := time.Now().Add(-time.Duration(input.Days) * 24 * time.Hour).Unix()

	for _, f := range features {
		if input.Days > 0 && f.Properties.Timestamp < cutoff {
			continue
		}
		// Source filter
		if input.Source != "all" && input.Source != "" {
			if normalizeSource(f.Properties.Satellite) != normalizeSource(input.Source) {
				continue
			}
		}

		if input.Confidence != "all" && input.Confidence != "" && normalizeConfidence(f.Properties.Confidence) != strings.ToLower(input.Confidence) {
			continue
		}

		// FRP filter
		if input.MinFRP > 0 && f.Properties.FRP < input.MinFRP {
			continue
		}
		if input.MaxFRP > 0 && f.Properties.FRP > input.MaxFRP {
			continue
		}

		// Intensity filter
		if input.Intensity != "all" && input.Intensity != "" {
			if !strings.EqualFold(f.Properties.Intensity, input.Intensity) {
				continue
			}
		}

		// Day/Night filter
		if input.DayNight != "all" && input.DayNight != "" {
			if strings.ToUpper(f.Properties.DayNight) != strings.ToUpper(input.DayNight) {
				continue
			}
		}

		// Region filter
		if input.Region != "all" && input.Region != "" {
			if f.Properties.Region != input.Region {
				continue
			}
		}

		// Time range filter (from_ts and to_ts)
		if input.FromTS > 0 && f.Properties.Timestamp < input.FromTS {
			continue
		}
		if input.ToTS > 0 && f.Properties.Timestamp > input.ToTS {
			continue
		}

		// Chile-only filter
		if input.ChileOnly && f.Properties.Country != "Chile" {
			continue
		}

		if input.ExcludeKnown && f.Properties.KnownSource != "" {
			continue
		}

		result = append(result, f)
	}

	return result
}

func filteredMetadata(metadata *Metadata, features []Feature) *Metadata {
	if metadata == nil {
		return nil
	}

	copy := *metadata
	if metadata.BoundingBox != nil {
		copy.BoundingBox = append([]float64(nil), metadata.BoundingBox...)
	}
	if metadata.Sources != nil {
		copy.Sources = append([]string(nil), metadata.Sources...)
	}
	copy.TotalCount = len(features)
	copy.LatestObservation = latestObservation(features)
	return &copy
}

// =============================================================================
// Background Worker
// =============================================================================

func startBackgroundWorker(ctx context.Context) {
	// Initial wind grid fetch
	log.Println("Fetching initial wind grid data...")
	if err := FetchWindGrid(); err != nil {
		log.Printf("Initial wind grid fetch failed: %v", err)
	} else {
		log.Printf("Wind grid loaded: %d monitoring points", len(ChileanMonitoringPoints))
	}

	// Initial fire data fetch
	if err := fetchFIRMSData(); err != nil {
		log.Printf("Initial fetch failed: %v", err)
	}

	// Ten days of VIIRS history for the repeated-heat mark; refreshed every 6 h.
	go startRecentHeatWorker(ctx)

	fireTicker := time.NewTicker(1 * time.Minute)
	windTicker := time.NewTicker(1 * time.Hour)    // Wind updates hourly
	cleanupTicker := time.NewTicker(1 * time.Hour) // Cleanup old fires hourly
	defer fireTicker.Stop()
	defer windTicker.Stop()
	defer cleanupTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("Background worker shutting down...")
			return
		case <-fireTicker.C:
			if err := fetchFIRMSData(); err != nil {
				log.Printf("Scheduled fetch failed: %v", err)
			}
			// Log fire history stats
			stats := fireHistory.GetStats()
			log.Printf("Fire history: %d grid groups, %d total detections",
				stats["total_unique_fires"], stats["total_detections"])
		case <-windTicker.C:
			log.Println("Refreshing wind grid data...")
			if err := FetchWindGrid(); err != nil {
				log.Printf("Wind grid refresh failed: %v", err)
			}
		case <-cleanupTicker.C:
			data, _ := cache.Get()
			fireHistory.Replace(retainedObservations(data.Features, time.Now()))
			removed := fireHistory.Cleanup()
			if removed > 0 {
				log.Printf("Fire history cleanup: removed %d groups outside the rolling 48-hour window", removed)
			}
		}
	}
}

// =============================================================================
// HTTP Handlers
// =============================================================================

func getFiresHandler(ctx context.Context, input *FiresInput) (*FiresOutput, error) {
	if err := validateFilters(input); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	data, _ := cache.Get()

	// Apply filters
	filtered := filterFeatures(data.Features, input)

	result := FeatureCollection{
		Type:     "FeatureCollection",
		Features: filtered,
		Metadata: filteredMetadata(data.Metadata, filtered),
	}

	return &FiresOutput{Body: result}, nil
}

func getHealthHandler(ctx context.Context, input *struct{}) (*HealthOutput, error) {
	cache.mu.RLock()
	data, lastUpdated := cache.data, cache.lastUpdated
	sourceCounts, sourceHealth := cache.sourceCount, cache.sourceHealth
	nextRefresh := cache.nextRefresh
	lastError, lastErrorAt := cache.lastError, cache.lastErrorAt
	cache.mu.RUnlock()
	if sourceHealth == nil {
		sourceHealth = make(map[string]SourceHealth)
		for _, source := range SatelliteSources {
			sourceHealth[source.Name] = SourceHealth{Status: "pending"}
		}
	}

	lastUpdatedStr := "never"
	if !lastUpdated.IsZero() {
		lastUpdatedStr = lastUpdated.Format(time.RFC3339)
	}

	status := "ok"
	lastErrorAtStr := ""
	if lastError != "" {
		status = "degraded"
		if !lastErrorAt.IsZero() {
			lastErrorAtStr = lastErrorAt.Format(time.RFC3339)
		}
	}

	providers := map[string]string{"firms": "ok", "wind": "ok", "fwi": "ok"}
	if lastError != "" || lastUpdated.IsZero() || time.Since(lastUpdated) > 3*time.Minute {
		providers["firms"] = "degraded"
	}
	windGrid.mu.RLock()
	if windGrid.lastError != "" || len(windGrid.points) < len(ChileanMonitoringPoints) || time.Since(windGrid.lastUpdated) > 2*time.Hour {
		providers["wind"] = "degraded"
	}
	for _, point := range windGrid.points {
		if point.ObservedAt.IsZero() || time.Since(point.ObservedAt) > 2*time.Hour {
			providers["wind"] = "degraded"
		}
	}
	windGrid.mu.RUnlock()
	fwiCache.mu.RLock()
	if len(fwiCache.data) == 0 {
		providers["fwi"] = "pending"
	} else if fwiCache.partial || time.Since(fwiCache.updatedAt) > fwiCacheTTL {
		providers["fwi"] = "degraded"
	}
	for _, value := range fwiCache.data {
		if value.ValidAt.IsZero() || value.ValidAt.Before(standardNoon(time.Now(), standardOffset(value.Latitude, value.Longitude))) {
			providers["fwi"] = "degraded"
		}
	}
	fwiCache.mu.RUnlock()
	for _, state := range providers {
		if state != "ok" {
			status = "degraded"
		}
	}
	latest := latestObservation(data.Features)
	var observationAge *int64
	if latest != nil {
		age := int64(time.Since(*latest).Seconds())
		observationAge = &age
	}
	return &HealthOutput{
		Body: HealthStatus{
			Status:                status,
			Providers:             providers,
			LatestObservation:     latest,
			ObservationAgeSeconds: observationAge,
			FireCount:             len(data.Features),
			LastUpdated:           lastUpdatedStr,
			Sources:               sourceCounts,
			SourceHealth:          sourceHealth,
			RefreshRate:           "1 minute",
			NextRefresh:           nextRefresh.Format(time.RFC3339),
			LastError:             lastError,
			LastErrorAt:           lastErrorAtStr,
		},
	}, nil
}

func getRegionsHandler(ctx context.Context, input *struct{}) (*struct{ Body map[string]string }, error) {
	regions := make(map[string]string)
	for code, region := range ChileanRegions {
		regions[code] = region.Name
	}
	return &struct{ Body map[string]string }{Body: regions}, nil
}

func exportHandler(w http.ResponseWriter, r *http.Request) {
	format := r.URL.Query().Get("format")
	if format == "" {
		format = "geojson"
	}

	if format != "csv" && format != "geojson" {
		http.Error(w, "format must be csv or geojson", http.StatusUnprocessableEntity)
		return
	}
	input, err := parseFireFilters(r.URL.Query())
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}

	data, _ := cache.Get()
	filtered := filterFeatures(data.Features, input)

	// Get metadata for notices
	var fetchedAt time.Time
	var sourceNotice string
	if data.Metadata != nil {
		fetchedAt = data.Metadata.FetchedAt
		sourceNotice = data.Metadata.SourceNotice
	}

	switch format {
	case "csv":
		w.Header().Set("Content-Type", "text/csv")
		w.Header().Set("Content-Disposition", "attachment; filename=fires.csv")

		writer := csv.NewWriter(w)
		writer.Write([]string{"latitude", "longitude", "observed_at", "fetched_at", "brightness", "frp", "confidence", "acq_date", "acq_time", "satellite", "daynight", "country", "region", "region_name", "intensity", "severity", "detection_count", "max_frp", "wind_speed", "wind_direction", "source_notice", "wind_available", "wind_location", "wind_distance_km", "wind_observed_at", "wind_context", "known_source", "known_source_name", "recent_heat_days"})

		for _, f := range filtered {
			p := f.Properties
			observedAtStr := ""
			if !p.ObservedAt.IsZero() {
				observedAtStr = p.ObservedAt.Format(time.RFC3339)
			}
			fetchedAtStr := ""
			if !fetchedAt.IsZero() {
				fetchedAtStr = fetchedAt.Format(time.RFC3339)
			}
			windSpeed, windDirection, windAt, windDistance := "", "", "", ""
			if p.WindAvailable {
				windSpeed = fmt.Sprintf("%.2f", p.WindSpeed)
				windDirection = fmt.Sprintf("%.0f", p.WindDirection)
				windDistance = fmt.Sprintf("%.1f", p.WindDistanceKM)
				if p.WindObservedAt != nil {
					windAt = p.WindObservedAt.Format(time.RFC3339)
				}
			}
			writer.Write([]string{
				fmt.Sprintf("%.5f", p.Latitude),
				fmt.Sprintf("%.5f", p.Longitude),
				observedAtStr,
				fetchedAtStr,
				fmt.Sprintf("%.2f", p.Brightness),
				fmt.Sprintf("%.2f", p.FRP),
				p.Confidence,
				p.AcqDate,
				p.AcqTime,
				p.Satellite,
				p.DayNight,
				p.Country,
				p.Region,
				p.RegionName,
				p.Intensity,
				p.Severity,
				fmt.Sprintf("%d", p.DetectionCount),
				fmt.Sprintf("%.2f", p.MaxFRP),
				windSpeed,
				windDirection,
				sourceNotice,
				strconv.FormatBool(p.WindAvailable), p.WindLocation, windDistance, windAt, "current regional reference; not observation-time wind or spread prediction",
				p.KnownSource, p.KnownSourceName, strconv.Itoa(p.RecentHeatDays),
			})
		}
		writer.Flush()

	default: // geojson
		w.Header().Set("Content-Type", "application/geo+json")
		w.Header().Set("Content-Disposition", "attachment; filename=fires.geojson")

		result := FeatureCollection{
			Type:     "FeatureCollection",
			Features: filtered,
			Metadata: filteredMetadata(data.Metadata, filtered),
		}
		json.NewEncoder(w).Encode(result)
	}
}

func wsHandler(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("WebSocket upgrade failed: %v", err)
		return
	}

	client := &WSClient{conn: conn, send: make(chan WSMessage, 8)}
	data, _ := cache.Get()
	client.send <- WSMessage{Type: "update", Payload: data}
	hub.register <- client
	go client.writePump(hub)
	conn.SetReadLimit(1024)
	conn.SetReadDeadline(time.Now().Add(75 * time.Second))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(75 * time.Second)) })
	defer func() { hub.unregister <- client }()
	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
	}

}

// Fire statistics endpoint
func getStatsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	stats := fireHistory.GetStats()
	json.NewEncoder(w).Encode(stats)
}

// Major fires endpoint (significant + major severity)
func getMajorFiresHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	majorFires := fireHistory.GetMajorFires()
	json.NewEncoder(w).Encode(majorFires)
}

// Wind data endpoint (using Open-Meteo free API)
func getWindHandler(w http.ResponseWriter, r *http.Request) {
	// Get wind data for Chile center
	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")

	if lat == "" {
		lat = "-33.45"
	}
	if lon == "" {
		lon = "-70.65"
	}

	latF, err := parseCoordinateParam("lat", lat, -90, 90)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	lonF, err := parseCoordinateParam("lon", lon, -180, 180)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	url := fmt.Sprintf(
		"https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&current=wind_speed_10m,wind_direction_10m&timezone=America/Santiago",
		latF, lonF,
	)

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, url, nil)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		http.Error(w, fmt.Sprintf("wind API returned status %d", resp.StatusCode), http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")

	if _, err := io.Copy(w, resp.Body); err != nil {
		log.Printf("Wind response write error: %v", err)
	}
}

// =============================================================================
// SPA Handler for frontend
// =============================================================================

// spaHandler serves static files and falls back to index.html for SPA routing
func spaHandler(staticDir string) http.Handler {
	fs := http.Dir(staticDir)
	fileServer := http.FileServer(fs)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path

		// Try to open the file
		f, err := fs.Open(path)
		if err != nil {
			// File doesn't exist, serve index.html for SPA routing
			http.ServeFile(w, r, staticDir+"/index.html")
			return
		}
		f.Close()

		// File exists, serve it
		fileServer.ServeHTTP(w, r)
	})
}

// =============================================================================
// Main
// =============================================================================

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("No .env file found, using environment variables")
	}

	if os.Getenv("NASA_FIRMS_API_KEY") == "" {
		log.Fatal("NASA_FIRMS_API_KEY is required. Set it in .env or environment.")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Start WebSocket hub
	go hub.run()

	// Start background worker
	go startBackgroundWorker(ctx)

	mux := http.NewServeMux()

	// Huma API
	api := humago.New(mux, huma.DefaultConfig("Wildfire Monitor API", "1.0.0"))

	huma.Get(api, "/api/fires", getFiresHandler,
		func(o *huma.Operation) {
			o.Summary = "Get fire locations with optional filters"
			o.Description = "Returns GeoJSON FeatureCollection of active fires in Chile. Supports filtering by source, confidence, FRP, day/night, and region."
			o.Tags = []string{"fires"}
		},
	)

	huma.Get(api, "/api/health", getHealthHandler,
		func(o *huma.Operation) {
			o.Summary = "Health check"
			o.Description = "Returns API health status, cache info, and source statistics"
			o.Tags = []string{"system"}
		},
	)

	huma.Get(api, "/api/regions", getRegionsHandler,
		func(o *huma.Operation) {
			o.Summary = "Get Chilean regions"
			o.Description = "Returns list of Chilean region codes and names for filtering"
			o.Tags = []string{"metadata"}
		},
	)

	// Non-Huma handlers for special cases
	mux.HandleFunc("/api/export", exportHandler)
	mux.HandleFunc("/api/wind", getWindHandler)
	mux.HandleFunc("/api/fwi", getFWIHandler)
	mux.HandleFunc("/api/stats", getStatsHandler)
	mux.HandleFunc("/api/major-fires", getMajorFiresHandler)
	mux.HandleFunc("/ws", wsHandler)

	// Serve static files (frontend) - check if static directory exists
	staticDir := "./static"
	if _, err := os.Stat(staticDir); err == nil {
		log.Println("Serving static files from ./static")
		mux.Handle("/", spaHandler(staticDir))
	}

	handler := corsMiddleware(mux)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8081"
	}

	log.Printf("Wildfire Monitor API starting on http://localhost:%s", port)
	log.Printf("WebSocket endpoint: ws://localhost:%s/ws", port)
	log.Printf("Refresh interval: 1 minute")
	for _, source := range SatelliteSources {
		log.Printf("Satellite source: %s", source.Name)
	}
	log.Printf("Fire Weather Index (FWI): /api/fwi")
	log.Printf("API Docs: http://localhost:%s/docs", port)

	server := &http.Server{Addr: ":" + port, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 70 * time.Second, IdleTimeout: 90 * time.Second}
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}
