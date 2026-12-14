package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
	"github.com/gorilla/websocket"
)

func TestFilterHTTPContractAndEmptyCollections(t *testing.T) {
	old := cache
	defer func() { cache = old }()
	now := time.Now().Add(-time.Minute).Unix()
	cache = &FireCache{}
	cache.Set(FeatureCollection{Type: "FeatureCollection", Metadata: &Metadata{}, Features: []Feature{
		testFeature("new", "Chile", "RM", "high", "MODIS", "93", "D", now, 50),
		testFeature("viirs", "Chile", "RM", "low", "VIIRS NOAA-21", "n", "N", now-3600, 10),
		testFeature("old", "Chile", "RM", "low", "VIIRS Suomi NPP", "n", "N", now-30*3600, 10),
	}}, nil)
	mux := http.NewServeMux()
	api := humago.New(mux, huma.DefaultConfig("test", "1"))
	huma.Get(api, "/api/fires", getFiresHandler)
	mux.HandleFunc("/api/export", exportHandler)
	for _, query := range []string{"days=10", "days=0", "days=abc", "source=bogus", "confidence=bogus", "intensity=bogus", "daynight=bogus", "region=bogus", "min_frp=bad", "max_frp=NaN", "min_frp=-1", "min_frp=40&max_frp=10", "from_ts=bad", "from_ts=20&to_ts=10", "chile_only=bad"} {
		t.Run(query, func(t *testing.T) {
			for _, path := range []string{"/api/fires?", "/api/export?"} {
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest("GET", path+query, nil))
				if rec.Code != 422 {
					t.Fatalf("%s%s returned%d", path, query, rec.Code)
				}
			}
		})
	}
	for _, tc := range []struct {
		query string
		count int
	}{{"days=1", 2}, {"days=2", 3}, {"source=Suomi", 1}, {"source=VIIRS_SNPP_NRT", 1}, {"source=NOAA-21", 1}, {"source=VIIRS_NOAA21_NRT", 1}, {"confidence=high", 1}, {"source=MODIS&confidence=high", 1}, {"confidence=low", 0}} {
		for _, path := range []string{"/api/fires?", "/api/export?"} {
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest("GET", path+tc.query, nil))
			var response FeatureCollection
			if rec.Code != 200 {
				t.Fatalf("%s: %s", path+tc.query, rec.Body.String())
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if response.Features == nil || len(response.Features) != tc.count {
				t.Fatalf("%s%s count=%d nil=%v", path, tc.query, len(response.Features), response.Features == nil)
			}
			if response.Metadata == nil || !reflect.DeepEqual(response.Metadata.LatestObservation, latestObservation(response.Features)) {
				t.Fatalf("%s%s latest observation does not match filtered data", path, tc.query)
			}
		}
	}
	rec := httptest.NewRecorder()
	exportHandler(rec, httptest.NewRequest("GET", "/api/export?format=xml", nil))
	if rec.Code != 422 {
		t.Fatal("unsupported export format accepted")
	}
}

func TestRollingHistoryExpiresPixelsAndDeduplicatesRefetches(t *testing.T) {
	now := time.Now().UTC()
	older := testFeature("grid", "Chile", "RM", "extreme", "MODIS", "93", "D", now.Add(-49*time.Hour).Unix(), 200)
	recent := testFeature("grid", "Chile", "RM", "low", "MODIS", "93", "D", now.Add(-time.Hour).Unix(), 5)
	for _, p := range []*Feature{&older, &recent} {
		p.Properties.Latitude = -33.45
		p.Properties.Longitude = -70.65
	}
	retained := retainedObservations([]Feature{older, recent, recent}, now)
	if len(retained) != 1 {
		t.Fatalf("retained %d observations", len(retained))
	}
	history := &FireHistory{fires: make(map[string]*FireRecord)}
	history.Replace(retained)
	history.Replace(retained)
	records := history.GetAll()
	if len(records) != 1 || records[0].DetectionCount != 1 || records[0].MaxFRP != 5 {
		t.Fatalf("history retained expired or duplicated pixels: %+v", records)
	}
}

func TestCSVPreservesLowConfidenceAndRejectsFabricatedObservations(t *testing.T) {
	csv := "latitude,longitude,frp,acq_date,acq_time,confidence\n-33.45,-70.65,3,2026-01-01,1200,l\n-33.45,-70.65,3,bad,1200,h\nNaN,-70.65,3,2026-01-01,1200,h\nabc,-70.65,3,2026-01-01,1200,h\n-33.45,-70.65,bad,2026-01-01,1200,h\n"
	features, err := parseCSV(strings.NewReader(csv), "VIIRS Suomi NPP")
	if err != nil {
		t.Fatal(err)
	}
	if len(features) != 1 || features[0].Properties.ConfidenceLevel != "low" {
		t.Fatalf("unexpected CSV results: %+v", features)
	}
}

// Published CFFDRS fixture derived from Van Wagner & Pickett (1985):
// https://raw.githubusercontent.com/cffdrs/cffdrs_r/4d20a303bf94febccce62f068cc8ffad0fec57c1/tests/testthat/data/fwi_01.csv
// Independent expected outputs are rounded in the source; recurrence stays unrounded.
func TestFWIPublishedTenDayRecurrence(t *testing.T) {
	rows := [][10]float64{
		{17, 42, 25, 0, 87.65, 8.545, 19.01, 10.78, 8.49, 10.04},
		{20, 21, 25, 2.4, 86.2, 10.4, 23.57, 8.771, 10.36, 9.22},
		{8.5, 40, 17, 0, 86.91, 11.8, 26.05, 6.478, 11.74, 7.517},
		{6.5, 25, 6, 0, 88.76, 13.18, 28.18, 4.851, 13.11, 6.095},
		{13, 34, 24, 0, 89.04, 15.44, 31.47, 12.51, 15.34, 14.73},
		{6, 40, 22, 0.4, 88.59, 16.47, 33.5, 10.6, 16.37, 13.36},
		{5.5, 52, 6, 0, 87.28, 17.24, 35.45, 3.923, 17.14, 5.796},
		{8.5, 46, 16, 0, 87.28, 18.49, 37.93, 6.494, 18.4, 9.502},
		{9.5, 54, 20, 0, 86.73, 19.68, 40.6, 7.347, 19.58, 10.88},
		{7, 93, 14, 9, 29.83, 10.14, 29.52, 0.006623, 10.91, 0.004191},
	}
	ffmc, dmc, dc := 85.0, 6.0, 15.0
	for day, row := range rows {
		ffmc = CalculateFFMC(row[0], row[1], row[2], row[3], ffmc)
		dmc = calculateDMCAtLatitude(row[0], row[1], row[3], dmc, 4, 40)
		dc = calculateDCAtLatitude(row[0], row[3], dc, 4, 40)
		isi, bui := CalculateISI(ffmc, row[2]), CalculateBUI(dmc, dc)
		values := []float64{ffmc, dmc, dc, isi, bui, CalculateFWI(isi, bui)}
		for i, value := range values {
			tolerance := 0.02
			if day == 9 && (i == 3 || i == 5) {
				tolerance = 1e-5
			}
			if !finite(value) || math.Abs(value-row[i+4]) > tolerance {
				t.Errorf("day%d component%d got%.8f want%.8f", day+1, i, value, row[i+4])
			}
		}
	}
}

func TestSouthernSeasonTablesAndSaturatedFuel(t *testing.T) {
	// NRCan 2008 guide Tables A3.1/A3.2, January and July, both Chile latitude bands.
	for _, tc := range []struct {
		latitude float64
		month    int
		le, lf   float64
	}{{-18, 1, 10.1, 6.4}, {-40, 1, 11.5, 6.4}, {-18, 7, 7.9, -1.6}, {-40, 7, 6.5, -1.6}} {
		dmc := calculateDMCAtLatitude(20, 50, 0, 6, tc.month, tc.latitude)
		want := 6 + 1.894*(20+1.1)*50*tc.le*0.0001
		if math.Abs(dmc-want) > 1e-8 {
			t.Errorf("DMC latitude%v month%d got%v want%v", tc.latitude, tc.month, dmc, want)
		}
		dc := calculateDCAtLatitude(-3, 0, 15, tc.month, tc.latitude)
		if math.Abs(dc-(15+math.Max(tc.lf, 0)/2)) > 1e-8 {
			t.Errorf("cold-season DC got%v", dc)
		}
	}
	if CalculateBUI(0, 0) != 0 || CalculateFWI(0, 0) != 0 {
		t.Fatal("saturated zero inputs must produce finite zeros")
	}
	if !math.IsNaN(CalculateDMC(20, 50, 0, 6, 0)) {
		t.Fatal("invalid month accepted")
	}
}

func TestWeatherReplayRequiresEveryHourAndAccumulatesRainToNoon(t *testing.T) {
	noon := time.Date(2026, 1, 2, 16, 0, 0, 0, time.UTC)
	samples := make(map[int64]weatherSample)
	for i := -23; i <= 24; i++ {
		samples[noon.Add(time.Duration(i)*time.Hour).Unix()] = weatherSample{20, 50, 10, 0}
	}
	rainy := samples[noon.Unix()]
	rainy.Rain = 3
	samples[noon.Unix()] = rainy
	result, err := replayFWI(samples, noon, noon.Add(24*time.Hour), -33.45, -70.65)
	if err != nil {
		t.Fatal(err)
	}
	if result.HistoryDays != 2 || result.Precipitation != 0 {
		t.Fatalf("wrong completed-day/rain window: %+v", result)
	}
	one, err := replayFWI(samples, noon, noon, -33.45, -70.65)
	if err != nil {
		t.Fatal(err)
	}
	if one.Precipitation != 3 {
		t.Fatal("rainfall ending at noon omitted")
	}
	if one.DC == result.DC {
		t.Fatal("moisture memory reset between days")
	}
	delete(samples, noon.Add(-time.Hour).Unix())
	if _, err := replayFWI(samples, noon, noon, -33.45, -70.65); err == nil {
		t.Fatal("missing rainfall hour accepted")
	}
	missing := hourlyWeather{Time: []int64{noon.Unix()}, Temperature: []*float64{nil}}
	if len(weatherSamples(missing)) != 0 {
		t.Fatal("null fields converted to zero")
	}
	if got := standardNoon(time.Date(2026, 1, 2, 15, 0, 0, 0, time.UTC), -4); !got.Equal(noon.Add(-24 * time.Hour)) {
		t.Fatal("future standard noon used")
	}
	if standardOffset(-45.57, -72.07) != -3 || standardOffset(-33.45, -70.65) != -4 {
		t.Fatal("incorrect standard timezone for Chile")
	}
}

func TestWeatherProviderStitchingAndDailyCache(t *testing.T) {
	oldClient, oldForecast, oldArchive := weatherHTTPClient, forecastURL, archiveURL
	defer func() {
		weatherHTTPClient, forecastURL, archiveURL = oldClient, oldForecast, oldArchive
		dailyFWI.Lock()
		dailyFWI.data = make(map[string]*FWIData)
		dailyFWI.Unlock()
	}()
	now := time.Date(2026, 10, 16, 20, 0, 0, 0, time.UTC)
	target := standardNoon(now, -4)
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Query().Get("timezone") != "GMT" || r.URL.Query().Get("timeformat") != "unixtime" {
			t.Error("hourly timestamps must be unambiguous UTC")
		}
		hourly := hourlyWeather{}
		from, to := target.AddDate(0, 0, -90), now.AddDate(0, 0, -7)
		if r.URL.Path == "/recent" {
			from = now.AddDate(0, 0, -8)
			to = now
		} else if r.URL.Query().Get("models") != "era5" {
			t.Error("archive model was not pinned")
		}
		for instant := from; !instant.After(to); instant = instant.Add(time.Hour) {
			temperature, humidity, wind, rain := 20.0, 50.0, 10.0, 0.0
			hourly.Time = append(hourly.Time, instant.Unix())
			hourly.Temperature = append(hourly.Temperature, &temperature)
			hourly.Humidity = append(hourly.Humidity, &humidity)
			hourly.Wind = append(hourly.Wind, &wind)
			hourly.Rain = append(hourly.Rain, &rain)
		}
		json.NewEncoder(w).Encode(weatherResponse{Hourly: hourly})
	}))
	defer server.Close()
	weatherHTTPClient = server.Client()
	forecastURL = server.URL + "/recent"
	archiveURL = server.URL + "/archive"
	dailyFWI.Lock()
	dailyFWI.data = make(map[string]*FWIData)
	dailyFWI.Unlock()
	first, err := fetchWeatherFWI(context.Background(), -33.45, -70.65, now)
	if err != nil {
		t.Fatal(err)
	}
	second, err := fetchWeatherFWI(context.Background(), -33.45, -70.65, now.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if calls != 2 || first.HistoryDays != 90 || first.FWI != second.FWI || !first.ValidAt.Equal(target) {
		t.Fatalf("daily cache/history calls%d first%+v second%+v", calls, first, second)
	}
}

func TestWindPartialFailurePreservesLastGoodAndBoundsDistanceAge(t *testing.T) {
	now := time.Now().UTC()
	wind := &WindGridCache{points: []WindPoint{{Name: "Santiago", Lat: -33.45, Lon: -70.65, Speed: 20, Direction: 180, ObservedAt: now}, {Name: "Arica", Lat: -18.48, Lon: -70.31, Speed: 5, ObservedAt: now}}}
	wind.merge([]WindPoint{{Name: "Arica", Lat: -18.48, Lon: -70.31, Speed: 7, ObservedAt: now}}, fmt.Errorf("partial"))
	point, _, available := wind.Nearest(-33.45, -70.65, now)
	if !available || point.Speed != 20 || wind.lastError == "" {
		t.Fatal("last good wind lost on partial failure")
	}
	if _, _, ok := wind.Nearest(-27, -66, now); ok {
		t.Fatal("distant regional wind mislabeled local")
	}
	if _, _, ok := wind.Nearest(-33.45, -70.65, now.Add(3*time.Hour)); ok {
		t.Fatal("expired wind used")
	}
}

func TestWebSocketSlowClientDoesNotBlockOtherClients(t *testing.T) {
	sockets := make(chan *websocket.Conn, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err == nil {
			sockets <- conn
		}
	}))
	defer server.Close()
	clients := []*WSClient{}
	for i := 0; i < 2; i++ {
		browser, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer browser.Close()
		conn := <-sockets
		defer conn.Close()
		clients = append(clients, &WSClient{conn: conn, send: make(chan WSMessage, 1)})
	}
	hub := newWSHub()
	for _, client := range clients {
		hub.clients[client] = true
	}
	clients[0].send <- WSMessage{Type: "old"}
	started := time.Now()
	hub.fanout(WSMessage{Type: "update"})
	if time.Since(started) > time.Second {
		t.Fatal("slow subscriber blocked broadcast")
	}
	if hub.clients[clients[0]] {
		t.Fatal("slow client not removed")
	}
	select {
	case message := <-clients[1].send:
		if message.Type != "update" {
			t.Fatal("wrong message")
		}
	default:
		t.Fatal("healthy client missed update")
	}
	// Repeated unregister is harmless and never closes a channel twice.
	hub.remove(clients[0])
	hub.remove(clients[1])
	hub.remove(clients[1])
	for i := 0; i < 1000; i++ {
		hub.BroadcastUpdate(FeatureCollection{})
	}
}

func TestOriginPolicy(t *testing.T) {
	for _, tc := range []struct {
		host, origin string
		want         bool
	}{{"app.example", "https://app.example", true}, {"localhost:8081", "http://localhost:3000", true}, {"app.example", "https://evil.example", false}, {"app.example", "http://localhost:3000", false}, {"app.example", "", true}} {
		req := httptest.NewRequest("GET", "http://"+tc.host+"/ws", nil)
		req.Header.Set("Origin", tc.origin)
		if allowedOrigin(req) != tc.want {
			t.Errorf("host%q origin%q", tc.host, tc.origin)
		}
	}
}

func TestWindProviderNullAndOutageNeverOverwriteWithCalm(t *testing.T) {
	oldClient, oldURL, oldGrid := weatherHTTPClient, forecastURL, windGrid
	defer func() { weatherHTTPClient, forecastURL, windGrid = oldClient, oldURL, oldGrid }()
	now := time.Now().UTC()
	windGrid = &WindGridCache{points: []WindPoint{{Name: "Santiago", Lat: -33.45, Lon: -70.65, Speed: 23, Direction: 90, ObservedAt: now}}}
	fail := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail {
			w.WriteHeader(503)
			return
		}
		values := make([]map[string]any, len(ChileanMonitoringPoints))
		for i := range values {
			values[i] = map[string]any{"current": map[string]any{"time": now.Unix(), "wind_speed_10m": nil, "wind_direction_10m": nil}}
		}
		values[0] = map[string]any{"current": map[string]any{"time": now.Unix(), "wind_speed_10m": 5, "wind_direction_10m": 100}}
		json.NewEncoder(w).Encode(values)
	}))
	defer server.Close()
	weatherHTTPClient = server.Client()
	forecastURL = server.URL
	for _, outage := range []bool{false, true} {
		fail = outage
		if err := FetchWindGrid(); err == nil {
			t.Fatal("degraded wind refresh reported success")
		}
		point, _, ok := windGrid.Nearest(-33.45, -70.65, now)
		if !ok || point.Speed != 23 {
			t.Fatalf("good wind overwritten: %+v", point)
		}
	}
}

func TestFIRMSSourceHealth(t *testing.T) {
	oldCache, oldHistory, oldFetch, oldHub := cache, fireHistory, fetchFromSourceFunc, hub
	defer func() { cache, fireHistory, fetchFromSourceFunc, hub = oldCache, oldHistory, oldFetch, oldHub }()
	cache = &FireCache{}
	fireHistory = &FireHistory{fires: make(map[string]*FireRecord)}
	hub = newWSHub()
	t.Setenv("NASA_FIRMS_API_KEY", "fixture")
	const name = "VIIRS NOAA-21"
	observed := time.Now().Add(-time.Hour).Unix()
	ids := map[string]string{name: "VIIRS_NOAA21_NRT", "VIIRS NOAA-20": "VIIRS_NOAA20_NRT", "MODIS": "MODIS_NRT"}
	mux := http.NewServeMux()
	huma.Get(humago.New(mux, huma.DefaultConfig("test", "1")), "/api/health", getHealthHandler)
	feature := testFeature("g", "Chile", "RM", "low", name, "n", "D", observed, 5)
	for _, tt := range []struct {
		stage, status string
		retained      bool
	}{
		{"startup", "pending", false},
		{"detections", "ok", true},
		{"partial outage", "failed", true},
		{"total outage", "failed", true},
		{"empty recovery", "empty", false},
	} {
		t.Run(tt.stage, func(t *testing.T) {
			cache = &FireCache{sourceCount: map[string]int{}}
			var lastSuccess *time.Time
			if tt.status == "failed" || tt.stage == "empty recovery" {
				cache.Set(FeatureCollection{Type: "FeatureCollection", Features: []Feature{feature}}, map[string]int{name: 1})
				_, at := cache.Get()
				success := at.UTC()
				lastSuccess = &success
				if tt.stage == "empty recovery" {
					cache.SetError(fmt.Errorf("previous poll failed"))
				}
			}
			fetchFromSourceFunc = func(url, source string) ([]Feature, error) {
				if ids[source] == "" || !strings.Contains(url, "/"+ids[source]+"/") {
					t.Fatalf("unexpected FIRMS source %q", source)
				}
				if tt.stage == "total outage" || (source == name && tt.stage == "partial outage") {
					return nil, fmt.Errorf("unavailable")
				}
				if source == name && tt.stage == "detections" {
					return []Feature{feature}, nil
				}
				return []Feature{}, nil
			}
			if tt.stage != "startup" {
				if err := fetchFIRMSData(); (err != nil) != (tt.stage == "total outage") {
					t.Fatalf("unexpected fetch result: %v", err)
				}
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/health", nil))
			var health HealthStatus
			if err := json.Unmarshal(rec.Body.Bytes(), &health); err != nil {
				t.Fatal(err)
			}
			result := health.SourceHealth[name]
			if result.Status != tt.status || len(health.SourceHealth) != len(ids) {
				t.Fatalf("unexpected source health: %+v", health.SourceHealth)
			}
			if (result.LatestObservation != nil) != tt.retained || (tt.retained && result.LatestObservation.Unix() != observed) {
				t.Fatalf("unexpected latest observation: %v", result.LatestObservation)
			}
			if tt.status == "failed" {
				if !reflect.DeepEqual(result.LastSuccessAt, lastSuccess) || health.Providers["firms"] != "degraded" {
					t.Fatalf("outage masked: %+v", health)
				}
			} else if tt.stage != "startup" {
				if result.LastSuccessAt == nil || health.Providers["firms"] != "ok" || health.SourceHealth["MODIS"].Status != "empty" {
					t.Fatalf("unexpected successful poll: %+v", health)
				}
			}
		})
	}
}

func TestFIRMSPartialOutagePreservesRecentSourceAndMarksDegraded(t *testing.T) {
	oldCache, oldHistory, oldFetch, oldHub := cache, fireHistory, fetchFromSourceFunc, hub
	defer func() { cache, fireHistory, fetchFromSourceFunc, hub = oldCache, oldHistory, oldFetch, oldHub }()
	cache = &FireCache{}
	fireHistory = &FireHistory{fires: make(map[string]*FireRecord)}
	hub = newWSHub()
	now := time.Now().Add(-time.Minute).Unix()
	previous := testFeature("old", "Chile", "RM", "low", "MODIS", "93", "D", now, 10)
	previous.Properties.Latitude = -33.45
	previous.Properties.Longitude = -70.65
	cache.Set(FeatureCollection{Type: "FeatureCollection", Features: []Feature{previous}}, nil)
	t.Setenv("NASA_FIRMS_API_KEY", "fixture")
	fetchFromSourceFunc = func(_ string, source string) ([]Feature, error) {
		if source == "MODIS" {
			return nil, fmt.Errorf("unavailable")
		}
		return []Feature{}, nil
	}
	if err := fetchFIRMSData(); err != nil {
		t.Fatal(err)
	}
	data, _ := cache.Get()
	if len(data.Features) != 1 || !data.Metadata.Partial {
		t.Fatalf("source loss hidden: %+v", data)
	}
	health, err := getHealthHandler(context.Background(), &struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	if health.Body.Providers["firms"] != "degraded" || health.Body.ObservationAgeSeconds == nil {
		t.Fatal("provider health/freshness missing")
	}
}

func TestHistoryPreservesDistinctPixelsInSameGridAndSatellitePass(t *testing.T) {
	history := &FireHistory{fires: make(map[string]*FireRecord)}
	observed := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	history.AddDetection(-33.4501, -70.6501, 10, "RM", "MODIS", "2026-01-01", "1200", observed, 0, 0)
	second := history.AddDetection(-33.4502, -70.6502, 100, "RM", "MODIS", "2026-01-01", "1200", observed, 0, 0)
	if second.DetectionCount != 2 || second.MaxFRP != 100 {
		t.Fatalf("distinct pixel lost: %+v", second)
	}
}

func TestFIRMSMalformedNumericRowsCannotPoisonJSONOrEraseCache(t *testing.T) {
	header := "latitude,longitude,frp,acq_date,acq_time,confidence,brightness,scan,track\n"
	valid := "-33.45,-70.65,3,2026-01-01,1200,h,310,1,1\n"
	for _, bad := range []string{
		"-33.45,-70.65,bad,2026-01-01,1200,h,310,1,1\n",
		"-33.45,-70.65,3,2026-01-01,1200,h,NaN,1,1\n",
		"-33.45,-70.65,3,2026-01-01,1200,h,310,+Inf,1\n",
		"-33.45,-70.65,3,2026-01-01,1200,h,310,1,bad\n",
		"-33.45,-70.65,3,2026-01-01,,h,310,1,1\n",
	} {
		if _, err := parseCSV(strings.NewReader(header+bad), "MODIS"); err == nil {
			t.Fatal("entirely invalid provider payload accepted as empty success")
		}
		features, err := parseCSV(strings.NewReader(header+bad+valid), "MODIS")
		if err != nil || len(features) != 1 || features[0].Properties.Brightness != 310 {
			t.Fatalf("invalid rows were not isolated: %v %+v", err, features)
		}
		if _, err := json.Marshal(FeatureCollection{Type: "FeatureCollection", Features: features}); err != nil {
			t.Fatalf("optional nonfinite data poisoned JSON: %v", err)
		}
	}
	features, err := parseCSV(strings.NewReader(header), "MODIS")
	if err != nil || features == nil || len(features) != 0 {
		t.Fatalf("valid header-only feed rejected: %v", err)
	}
	for _, invalid := range []string{"", "12000", "12x0", "+432"} {
		if _, at := parseFIRMSTime("2026-01-01", invalid); !at.IsZero() {
			t.Fatalf("invalid acquisition time %q accepted", invalid)
		}
	}
	if _, at := parseFIRMSTime("2026-01-01", "432"); at.Hour() != 4 || at.Minute() != 32 {
		t.Fatal("legitimate unpadded acquisition time rejected")
	}
}
