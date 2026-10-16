package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"sync"
	"time"
)

var weatherHTTPClient = &http.Client{Timeout: 12 * time.Second}
var forecastURL = "https://api.open-meteo.com/v1/forecast"
var archiveURL = "https://archive-api.open-meteo.com/v1/archive"

// Pointer fields distinguish missing or null upstream samples from actual zero.
type hourlyWeather struct {
	Time        []int64    `json:"time"`
	Temperature []*float64 `json:"temperature_2m"`
	Humidity    []*float64 `json:"relative_humidity_2m"`
	Wind        []*float64 `json:"wind_speed_10m"`
	Rain        []*float64 `json:"precipitation"`
}
type weatherSample struct{ Temperature, Humidity, Wind, Rain float64 }
type weatherResponse struct {
	Hourly hourlyWeather `json:"hourly"`
}

func getWeatherJSON(ctx context.Context, endpoint string, query url.Values, output any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return fmt.Errorf("invalid weather request")
	}
	resp, err := weatherHTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("weather request unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("weather provider returned %d", resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(output); err != nil {
		return fmt.Errorf("invalid weather response")
	}
	return nil
}

func weatherSamples(hourly hourlyWeather) map[int64]weatherSample {
	result := make(map[int64]weatherSample)
	for i, timestamp := range hourly.Time {
		arrays := [][]*float64{hourly.Temperature, hourly.Humidity, hourly.Wind, hourly.Rain}
		values := [4]float64{}
		valid := true
		for j, array := range arrays {
			if i >= len(array) || array[i] == nil || !finite(*array[i]) {
				valid = false
				break
			}
			values[j] = *array[i]
		}
		if !valid || values[0] < -90 || values[0] > 60 || values[1] < 0 || values[1] > 100 || values[2] < 0 || values[2] > 500 || values[3] < 0 {
			continue
		}
		result[timestamp] = weatherSample{values[0], values[1], values[2], values[3]}
	}
	return result
}

// Chile's standard noon: central/northern regions UTC-4; Aysén and Magallanes UTC-3.
// No daylight-saving adjustment is applied to the daily FWI observation time.
func standardOffset(lat, lon float64) int {
	switch determineRegion(lat, lon) {
	case "XI", "XII":
		return -3
	}
	return -4
}
func standardNoon(now time.Time, offset int) time.Time {
	local := now.In(time.FixedZone("standard", offset*3600))
	noon := time.Date(local.Year(), local.Month(), local.Day(), 12, 0, 0, 0, local.Location())
	if noon.After(now) {
		noon = noon.AddDate(0, 0, -1)
	}
	return noon.UTC()
}

var dailyFWI = struct {
	sync.Mutex
	data map[string]*FWIData
}{data: make(map[string]*FWIData)}

func FetchWeatherAndCalculateFWI(lat, lon float64) (*FWIData, error) {
	return fetchWeatherFWI(context.Background(), lat, lon, time.Now())
}
func fetchWeatherFWI(parent context.Context, lat, lon float64, now time.Time) (*FWIData, error) {
	target := standardNoon(now, standardOffset(lat, lon))
	key := fmt.Sprintf("%.4f,%.4f", lat, lon)
	dailyFWI.Lock()
	cached := dailyFWI.data[key]
	if cached != nil && cached.ValidAt.Equal(target) {
		copy := *cached
		dailyFWI.Unlock()
		return &copy, nil
	}
	dailyFWI.Unlock()
	ctx, cancel := context.WithTimeout(parent, 24*time.Second)
	defer cancel()
	start := target.AddDate(0, 0, -90)
	query := url.Values{"latitude": {strconv.FormatFloat(lat, 'f', 4, 64)}, "longitude": {strconv.FormatFloat(lon, 'f', 4, 64)}, "hourly": {"temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation"}, "timezone": {"GMT"}, "timeformat": {"unixtime"}, "wind_speed_unit": {"kmh"}}
	query.Set("start_date", start.Format("2006-01-02"))
	query.Set("end_date", now.UTC().AddDate(0, 0, -7).Format("2006-01-02"))
	query.Set("models", "era5")
	var historical weatherResponse
	if err := getWeatherJSON(ctx, archiveURL, query, &historical); err != nil {
		return nil, err
	}
	query.Del("start_date")
	query.Del("end_date")
	query.Del("models")
	query.Set("past_days", "8")
	query.Set("forecast_days", "1")
	var recent weatherResponse
	if err := getWeatherJSON(ctx, forecastURL, query, &recent); err != nil {
		return nil, err
	}
	samples := weatherSamples(recent.Hourly)
	for timestamp, sample := range weatherSamples(historical.Hourly) {
		samples[timestamp] = sample
	}
	result, err := replayFWI(samples, target.AddDate(0, 0, -89), target, lat, lon)
	if err != nil {
		return nil, err
	}
	result.UpdatedAt = now.UTC()
	dailyFWI.Lock()
	// Bound arbitrary coordinate cache; monitoring-point results are also retained by FWICache.
	if len(dailyFWI.data) >= 128 {
		dailyFWI.data = make(map[string]*FWIData)
	}
	dailyFWI.data[key] = result
	dailyFWI.Unlock()
	copy := *result
	return &copy, nil
}

func replayFWI(samples map[int64]weatherSample, first, last time.Time, lat, lon float64) (*FWIData, error) {
	ffmc, dmc, dc := defaultFFMC, defaultDMC, defaultDC
	result := &FWIData{Latitude: lat, Longitude: lon, Initialization: "estimated: FFMC=85,DMC=6,DC=15 at history start; no overwintering", Method: "1985/1987 daily FWI; ERA5 plus recent Open-Meteo hourly weather; standard noon; 24-hour rainfall; not locally calibrated"}
	for noon := first; !noon.After(last); noon = noon.Add(24 * time.Hour) {
		sample, ok := samples[noon.Unix()]
		if !ok {
			return nil, fmt.Errorf("incomplete noon weather for %s", noon.Format("2006-01-02"))
		}
		rain := 0.0
		for hour := 0; hour < 24; hour++ {
			observation, exists := samples[noon.Add(-time.Duration(hour)*time.Hour).Unix()]
			if !exists {
				return nil, fmt.Errorf("incomplete 24-hour weather for %s", noon.Format("2006-01-02"))
			}
			rain += observation.Rain
		}
		ffmc = CalculateFFMC(sample.Temperature, sample.Humidity, sample.Wind, rain, ffmc)
		dmc = calculateDMCAtLatitude(sample.Temperature, sample.Humidity, rain, dmc, int(noon.Month()), lat)
		dc = calculateDCAtLatitude(sample.Temperature, rain, dc, int(noon.Month()), lat)
		isi := CalculateISI(ffmc, sample.Wind)
		bui := CalculateBUI(dmc, dc)
		fwi := CalculateFWI(isi, bui)
		for _, value := range []float64{ffmc, dmc, dc, isi, bui, fwi} {
			if !finite(value) {
				return nil, fmt.Errorf("non-finite FWI")
			}
		}
		result.Temperature, result.Humidity, result.WindSpeed, result.Precipitation = sample.Temperature, sample.Humidity, sample.Wind, rain
		// Preserve full precision for recurrence; round only the response.
		rounded := func(v float64) float64 { return math.Round(v*10) / 10 }
		result.FFMC, result.DMC, result.DC, result.ISI, result.BUI, result.FWI = rounded(ffmc), rounded(dmc), rounded(dc), rounded(isi), rounded(bui), rounded(fwi)
		result.DangerClass, result.DangerColor, result.SpreadPotential = GetDangerClass(fwi)
		result.HistoryDays++
		result.ValidAt = noon
	}
	if result.HistoryDays == 0 {
		return nil, fmt.Errorf("empty FWI history")
	}
	return result, nil
}

type WindPoint struct {
	Name       string    `json:"name"`
	Lat        float64   `json:"lat"`
	Lon        float64   `json:"lon"`
	Speed      float64   `json:"speed"`
	Direction  float64   `json:"direction"`
	ObservedAt time.Time `json:"observed_at"`
}
type WindGridCache struct {
	mu          sync.RWMutex
	points      []WindPoint
	lastUpdated time.Time
	lastError   string
}

var windGrid = &WindGridCache{}

func distanceKM(lat1, lon1, lat2, lon2 float64) float64 {
	rad := math.Pi / 180
	a := math.Pow(math.Sin((lat2-lat1)*rad/2), 2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Pow(math.Sin((lon2-lon1)*rad/2), 2)
	return 6371 * 2 * math.Asin(math.Sqrt(math.Min(1, a)))
}
func (w *WindGridCache) Nearest(lat, lon float64, now time.Time) (WindPoint, float64, bool) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	distance := 100.0
	var nearest WindPoint
	found := false
	for _, point := range w.points {
		if point.ObservedAt.IsZero() || now.Sub(point.ObservedAt) > 2*time.Hour || point.ObservedAt.After(now.Add(5*time.Minute)) {
			continue
		}
		d := distanceKM(lat, lon, point.Lat, point.Lon)
		if d <= distance {
			nearest, distance, found = point, d, true
		}
	}
	if !found {
		return WindPoint{}, 0, false
	}
	return nearest, distance, true
}
func (w *WindGridCache) GetWindForLocation(lat, lon float64) (float64, float64) {
	point, _, _ := w.Nearest(lat, lon, time.Now())
	return point.Speed, point.Direction
}
func (w *WindGridCache) IsStale() bool {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return time.Since(w.lastUpdated) > 2*time.Hour
}
func windTime(point WindPoint, available bool) *time.Time {
	if !available {
		return nil
	}
	value := point.ObservedAt
	return &value
}

func FetchWindGrid() error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	lats, lons := "", ""
	for i, point := range ChileanMonitoringPoints {
		if i > 0 {
			lats += ","
			lons += ","
		}
		lats += strconv.FormatFloat(point.Lat, 'f', 4, 64)
		lons += strconv.FormatFloat(point.Lon, 'f', 4, 64)
	}
	query := url.Values{"latitude": {lats}, "longitude": {lons}, "current": {"wind_speed_10m,wind_direction_10m"}, "timezone": {"GMT"}, "timeformat": {"unixtime"}, "wind_speed_unit": {"kmh"}}
	var data []struct {
		Current struct {
			Time      int64    `json:"time"`
			Speed     *float64 `json:"wind_speed_10m"`
			Direction *float64 `json:"wind_direction_10m"`
		} `json:"current"`
	}
	err := getWeatherJSON(ctx, forecastURL, query, &data)
	updates := []WindPoint{}
	if err == nil {
		for i, item := range data {
			if i >= len(ChileanMonitoringPoints) {
				break
			}
			current := item.Current
			if current.Time == 0 || current.Speed == nil || current.Direction == nil || !finite(*current.Speed) || !finite(*current.Direction) || *current.Speed < 0 || *current.Direction < 0 || *current.Direction > 360 {
				continue
			}
			p := ChileanMonitoringPoints[i]
			updates = append(updates, WindPoint{Name: p.Name, Lat: p.Lat, Lon: p.Lon, Speed: *current.Speed, Direction: *current.Direction, ObservedAt: time.Unix(current.Time, 0).UTC()})
		}
	}
	if err == nil && len(updates) < len(ChileanMonitoringPoints) {
		err = fmt.Errorf("wind available for %d/%d points", len(updates), len(ChileanMonitoringPoints))
	}
	windGrid.merge(updates, err)
	return err
}
func (w *WindGridCache) merge(updates []WindPoint, err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	merged := make(map[string]WindPoint)
	for _, point := range w.points {
		merged[point.Name] = point
	}
	for _, point := range updates {
		merged[point.Name] = point
	}
	w.points = []WindPoint{}
	for _, point := range merged {
		w.points = append(w.points, point)
	}
	sort.Slice(w.points, func(i, j int) bool { return w.points[i].Name < w.points[j].Name })
	if len(updates) > 0 {
		w.lastUpdated = time.Now()
	}
	w.lastError = ""
	if err != nil {
		w.lastError = err.Error()
	}
}
