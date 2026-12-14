package main

import (
	"context"
	"encoding/csv"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// withKnownSources swaps the generated mask for a test one.
func withKnownSources(t *testing.T, sources map[string]KnownSource) {
	t.Helper()
	old := knownSources
	knownSources = sources
	t.Cleanup(func() { knownSources = old })
}

// The generated mask must be keyed exactly like GetGridID, or no live detection
// would ever match it. This catches rounding drift between Python and Go.
func TestKnownSourcesMaskIsWellFormed(t *testing.T) {
	if len(knownSources) == 0 {
		t.Fatal("known-sources mask is empty")
	}
	kinds := map[string]bool{KnownIndustry: true, KnownRepeated: true, KnownVolcano: true, KnownDesert: true, KnownSea: true}
	for key, source := range knownSources {
		lat, lon, ok := strings.Cut(key, "_")
		if !ok {
			t.Fatalf("key %q is not lat_lon", key)
		}
		latValue, latErr := strconv.ParseFloat(lat, 64)
		lonValue, lonErr := strconv.ParseFloat(lon, 64)
		if latErr != nil || lonErr != nil || GetGridID(latValue, lonValue) != key {
			t.Fatalf("key %q does not round-trip through GetGridID", key)
		}
		if latValue < ChileSouth-1 || latValue > ChileNorth+1 || lonValue < -110 || lonValue > ChileEast+1 {
			t.Fatalf("key %q is outside Chile", key)
		}
		if !kinds[source.Kind] {
			t.Fatalf("key %q has unknown kind %q", key, source.Kind)
		}
		if source.Days < 0 || (source.FirstYear != 0 && source.FirstYear > source.LastYear) {
			t.Fatalf("key %q has inconsistent days/years: %+v", key, source)
		}
	}
}

func TestParseRecordTagsKnownSources(t *testing.T) {
	withKnownSources(t, map[string]KnownSource{
		"-34.11_-70.46": {Kind: KnownIndustry, Days: 5323, FirstYear: 2001, LastYear: 2024, Name: "Fundición Caletones"},
	})
	now := time.Now().UTC()
	rows := "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n" +
		"-34.1098,-70.4612,330.1,0.4,0.4," + now.Format("2006-01-02") + ",1800,N,VIIRS,n,2.0NRT,290.2,12.5,D\n" +
		"-37.2000,-72.5000,330.1,0.4,0.4," + now.Format("2006-01-02") + ",1800,N,VIIRS,n,2.0NRT,290.2,12.5,D\n"
	features, err := parseCSV(strings.NewReader(rows), "VIIRS NOAA-20")
	if err != nil || len(features) != 2 {
		t.Fatalf("parse: %v (%d features)", err, len(features))
	}
	smelter, forest := features[0].Properties, features[1].Properties
	if smelter.KnownSource != KnownIndustry || smelter.KnownSourceName != "Fundición Caletones" || smelter.KnownSourceDays != 5323 || smelter.KnownSourceFirstYear != 2001 || smelter.KnownSourceLastYear != 2024 {
		t.Fatalf("smelter not tagged: %+v", smelter)
	}
	if forest.KnownSource != "" || forest.KnownSourceName != "" || forest.KnownSourceDays != 0 {
		t.Fatalf("ordinary detection tagged: %+v", forest)
	}
}

func TestKnownSourcesStayOutOfMajorFiresAndSeverityCounts(t *testing.T) {
	withKnownSources(t, map[string]KnownSource{"-34.11_-70.46": {Kind: KnownIndustry}})
	h := &FireHistory{fires: make(map[string]*FireRecord)}
	start := time.Now().Add(-10 * time.Hour)
	for i := 0; i < 12; i++ { // many intense detections over hours: "major" if it were a fire
		at := start.Add(time.Duration(i) * 50 * time.Minute)
		h.AddDetection(-34.11, -70.46, 120, "VI", "VIIRS NOAA-20", at.Format("2006-01-02"), at.Format("1504"), at, 0, 0)
		h.AddDetection(-37.20, -72.50, 120, "VIII", "VIIRS NOAA-20", at.Format("2006-01-02"), at.Format("1504"), at, 0, 0)
	}
	major := h.GetMajorFires()
	if len(major) != 1 || major[0].GridID != "-37.20_-72.50" {
		t.Fatalf("major fires should list only the forest cell, got %+v", major)
	}
	stats := h.GetStats()
	if stats["known_source_groups"] != 1 {
		t.Fatalf("known_source_groups = %v", stats["known_source_groups"])
	}
	bySeverity := stats["by_severity"].(map[string]int)
	if total := bySeverity["minor"] + bySeverity["moderate"] + bySeverity["significant"] + bySeverity["major"]; total != 1 {
		t.Fatalf("severity counts should cover only the forest cell: %v", bySeverity)
	}
}

func TestExcludeKnownFilterAndExportColumns(t *testing.T) {
	old := cache
	defer func() { cache = old }()
	now := time.Now().Add(-time.Minute).Unix()
	known := testFeature("-34.11_-70.46", "Chile", "VI", "low", "VIIRS NOAA-20", "n", "D", now, 10)
	known.Properties.KnownSource, known.Properties.KnownSourceName = KnownIndustry, "Fundición Caletones"
	fire := testFeature("-37.20_-72.50", "Chile", "VIII", "low", "VIIRS NOAA-20", "n", "D", now, 10)
	fire.Properties.RecentHeatDays = 7
	cache = &FireCache{}
	cache.Set(FeatureCollection{Type: "FeatureCollection", Features: []Feature{known, fire}}, nil)

	if got := filterFeatures(cache.data.Features, &FiresInput{Days: 2, ExcludeKnown: true}); len(got) != 1 || got[0].Properties.KnownSource != "" {
		t.Fatalf("exclude_known kept %d features", len(got))
	}
	if _, err := parseFireFilters(map[string][]string{"exclude_known": {"maybe"}}); err == nil {
		t.Fatal("invalid exclude_known accepted")
	}

	rec := httptest.NewRecorder()
	exportHandler(rec, httptest.NewRequest("GET", "/api/export?format=csv", nil))
	rows, err := csv.NewReader(rec.Body).ReadAll()
	if err != nil || len(rows) != 3 {
		t.Fatalf("csv: %v rows=%d", err, len(rows))
	}
	col := map[string]int{}
	for i, name := range rows[0] {
		col[name] = i
	}
	for _, name := range []string{"known_source", "known_source_name", "recent_heat_days"} {
		if _, ok := col[name]; !ok {
			t.Fatalf("csv lacks %s", name)
		}
	}
	if rows[1][col["known_source"]] != KnownIndustry || rows[1][col["known_source_name"]] != "Fundición Caletones" || rows[2][col["recent_heat_days"]] != "7" {
		t.Fatalf("csv values wrong: %v / %v", rows[1], rows[2])
	}
	rec = httptest.NewRecorder()
	exportHandler(rec, httptest.NewRequest("GET", "/api/export?format=csv&exclude_known=true", nil))
	if rows, _ = csv.NewReader(rec.Body).ReadAll(); len(rows) != 2 {
		t.Fatalf("export with exclude_known returned %d rows", len(rows))
	}
}

func heatFeature(lat, lon float64, satellite, date string) Feature {
	return Feature{Properties: Properties{Latitude: lat, Longitude: lon, Satellite: satellite, AcqDate: date}}
}

func TestRecentHeatMarksOnlyRepeatedCells(t *testing.T) {
	withKnownSources(t, map[string]KnownSource{})
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	day := func(back int) string { return now.AddDate(0, 0, -back).Format("2006-01-02") }
	stored := map[string]map[string]struct{}{}
	for _, back := range []int{1, 2, 3, 4, 5, 12} { // 5 days inside the window, 1 outside
		addHeatDay(stored, "-26.93_-70.29", day(back))
	}
	for _, back := range []int{1, 2, 3, 4, 5, 6} {
		addHeatDay(stored, "-37.20_-72.50", day(back))
	}
	r := &RecentHeat{days: stored}
	features := []Feature{
		heatFeature(-26.93, -70.29, "VIIRS NOAA-21", day(0)), // today's pass is the 6th day
		heatFeature(-37.20, -72.50, "MODIS", day(0)),         // already 6 stored days
		heatFeature(-40.98, -73.51, "VIIRS NOAA-20", day(0)), // one day only
	}
	for _, back := range []int{1, 2, 3, 4, 5, 6} {
		addHeatDay(stored, "-34.11_-70.46", day(back))
	}
	known := heatFeature(-34.11, -70.46, "VIIRS NOAA-20", day(0))
	known.Properties.KnownSource = KnownIndustry
	features = append(features, known)

	r.Tag(features, now)
	if got := features[0].Properties.RecentHeatDays; got != 6 {
		t.Fatalf("live pass should complete 6 days, got %d", got)
	}
	if got := features[1].Properties.RecentHeatDays; got != 6 {
		t.Fatalf("stored days should count for any satellite's detection, got %d", got)
	}
	if got := features[2].Properties.RecentHeatDays; got != 0 {
		t.Fatalf("one-day cell marked: %d", got)
	}
	if got := features[3].Properties.RecentHeatDays; got != 0 {
		t.Fatalf("known source should keep its own label, got %d", got)
	}

	modisOnly := []Feature{heatFeature(-26.93, -70.29, "MODIS", day(0))}
	r.Tag(modisOnly, now)
	if got := modisOnly[0].Properties.RecentHeatDays; got != 0 {
		t.Fatalf("MODIS passes must not count toward the VIIRS-calibrated rule, got %d", got)
	}
}

func TestParseHeatRows(t *testing.T) {
	rows, err := parseHeatRows(strings.NewReader("latitude,longitude,bright_ti4,acq_date,acq_time\n-26.93,-70.29,330,2026-12-01,0510\nbad,-70.1,330,2026-12-01,0510\n"))
	if err != nil || len(rows) != 1 || rows[0].date != "2026-12-01" || rows[0].lat != -26.93 {
		t.Fatalf("rows=%+v err=%v", rows, err)
	}
	if _, err := parseHeatRows(strings.NewReader("Invalid day range. Expects [1..5].")); err == nil {
		t.Fatal("FIRMS plain-text error accepted as data")
	}
}

func TestRefreshRecentHeatAsksForTenDaysInFiveDayChunks(t *testing.T) {
	t.Setenv("NASA_FIRMS_API_KEY", "test-key")
	old := fetchHeatRowsFunc
	defer func() { fetchHeatRowsFunc = old }()
	oldCounts := recentHeat
	defer func() { recentHeat = oldCounts }()
	recentHeat = &RecentHeat{}

	var urls []string
	fetchHeatRowsFunc = func(ctx context.Context, url string) ([]heatRow, error) {
		urls = append(urls, url)
		return []heatRow{{lat: -26.93, lon: -70.29, date: url[len(url)-10:]}}, nil
	}
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	if err := refreshRecentHeat(context.Background(), now); err != nil {
		t.Fatal(err)
	}
	want := []string{"VIIRS_NOAA20_NRT", "/5/2026-12-01", "VIIRS_NOAA20_NRT", "/5/2026-12-06", "VIIRS_NOAA21_NRT", "/5/2026-12-01", "VIIRS_NOAA21_NRT", "/5/2026-12-06"}
	if len(urls) != 4 {
		t.Fatalf("expected 4 requests, got %v", urls)
	}
	for i, url := range urls {
		if !strings.Contains(url, want[2*i]) || !strings.HasSuffix(url, want[2*i+1]) {
			t.Fatalf("request %d = %s", i, url)
		}
	}
	if got := len(recentHeat.days["-26.93_-70.29"]); got != 2 {
		t.Fatalf("stored %d distinct days, want 2", got)
	}

	fetchHeatRowsFunc = func(ctx context.Context, url string) ([]heatRow, error) { return nil, os.ErrDeadlineExceeded }
	if err := refreshRecentHeat(context.Background(), now); err == nil || len(recentHeat.days) == 0 {
		t.Fatal("a failed refresh must report the error and keep the previous counts")
	}
}

// Cells the research session checked by hand against the notebooks. If a
// regeneration moves any of these, the mask changed meaning, not just numbers.
func TestKnownSourcesMaskPinsResearchCells(t *testing.T) {
	for key, want := range map[string]KnownSource{
		"-34.11_-70.46": {Kind: KnownIndustry, Name: "Fundición Caletones", Days: 4373, FirstYear: 2000, LastYear: 2024},
		"-39.42_-71.94": {Kind: KnownVolcano, Name: "Volcán Villarrica", Days: 1337, FirstYear: 2001, LastYear: 2024},
		"-36.87_-71.38": {Kind: KnownVolcano, Name: "Nevados de Chillán", Days: 768, FirstYear: 2017, LastYear: 2022},
		"-22.22_-69.57": {Kind: KnownDesert, Days: 49, FirstYear: 2015, LastYear: 2024},
		"-52.93_-70.81": {Kind: KnownSea, Days: 176, FirstYear: 2012, LastYear: 2023},
		"-37.51_-72.65": {Kind: KnownRepeated, Days: 184, FirstYear: 2010, LastYear: 2024},
	} {
		if got, ok := knownSources[key]; !ok || got != want {
			t.Errorf("%s = %+v (present %v), want %+v", key, got, ok, want)
		}
	}
	// Where the Santa Gertrudis fire (Quillón, 2023, 14,672 ha) started: must never be labelled.
	for _, key := range []string{"-36.75_-72.58", "-36.73_-72.47"} {
		if got, ok := knownSources[key]; ok {
			t.Errorf("%s is a forest-fire start cell but is labelled %+v", key, got)
		}
	}
}

// High-intensity alert banners were removed (2026-12-01): a fetch with intense
// detections, ordinary or at a smelter, must only publish the data update.
func TestFetchPublishesNoHighIntensityAlerts(t *testing.T) {
	oldCache, oldHistory, oldFetch, oldHub := cache, fireHistory, fetchFromSourceFunc, hub
	defer func() { cache, fireHistory, fetchFromSourceFunc, hub = oldCache, oldHistory, oldFetch, oldHub }()
	withKnownSources(t, map[string]KnownSource{"-22.32_-68.88": {Kind: KnownIndustry, Name: "Fundición Chuquicamata"}})
	cache = &FireCache{}
	fireHistory = &FireHistory{fires: make(map[string]*FireRecord)}
	hub = newWSHub()
	t.Setenv("NASA_FIRMS_API_KEY", "fixture")
	now := time.Now().Add(-time.Minute).Unix()
	fire := testFeature("", "Chile", "X", "extreme", "VIIRS NOAA-20", "h", "D", now, 300)
	fire.Properties.Latitude, fire.Properties.Longitude = -40.98, -73.51
	smelter := testFeature("", "Chile", "II", "high", "VIIRS NOAA-20", "h", "D", now, 57)
	smelter.Properties.Latitude, smelter.Properties.Longitude = -22.32, -68.88
	fetchFromSourceFunc = func(_ string, source string) ([]Feature, error) {
		if source == "VIIRS NOAA-20" {
			return []Feature{fire, smelter}, nil
		}
		return []Feature{}, nil
	}
	if err := fetchFIRMSData(); err != nil {
		t.Fatal(err)
	}
	if len(hub.broadcast) == 0 {
		t.Fatal("the data update was not published")
	}
	for len(hub.broadcast) > 0 {
		if message := <-hub.broadcast; message.Type != "update" {
			t.Fatalf("unexpected %q message published", message.Type)
		}
	}
}
