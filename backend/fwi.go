package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"sync"
	"time"
)

// =============================================================================
// Fire Weather Index (FWI) System
// Based on the Canadian Forest Fire Weather Index System
// Reference: https://cwfis.cfs.nrcan.gc.ca/background/summary/fwi
// =============================================================================

// FWIData holds the calculated Fire Weather Index components
type FWIData struct {
	// Input values
	Temperature   float64 `json:"temperature"`   // °C
	Humidity      float64 `json:"humidity"`      // %
	WindSpeed     float64 `json:"wind_speed"`    // km/h
	Precipitation float64 `json:"precipitation"` // mm (24h)

	// Fuel Moisture Codes
	FFMC float64 `json:"ffmc"` // Fine Fuel Moisture Code (0-101)
	DMC  float64 `json:"dmc"`  // Duff Moisture Code (0-∞)
	DC   float64 `json:"dc"`   // Drought Code (0-∞)

	// Fire Behavior Indices
	ISI float64 `json:"isi"` // Initial Spread Index
	BUI float64 `json:"bui"` // Buildup Index
	FWI float64 `json:"fwi"` // Fire Weather Index

	// Danger rating
	DangerClass     string `json:"danger_class"`     // Low, Moderate, High, Very High, Extreme
	DangerColor     string `json:"danger_color"`     // Color code for UI
	SpreadPotential string `json:"spread_potential"` // Description

	// Metadata
	Location       string    `json:"location"`
	Latitude       float64   `json:"latitude"`
	Longitude      float64   `json:"longitude"`
	UpdatedAt      time.Time `json:"updated_at"`
	ValidAt        time.Time `json:"valid_at"`
	HistoryDays    int       `json:"history_days"`
	Initialization string    `json:"initialization"`
	Method         string    `json:"method"`
	Stale          bool      `json:"stale"`
}

const (
	defaultFFMC = 85.0
	defaultDMC  = 6.0
	defaultDC   = 15.0
	fwiCacheTTL = 10 * time.Minute
)

type FWICache struct {
	mu        sync.RWMutex
	data      map[string]*FWIData
	updatedAt time.Time
	partial   bool
}

var (
	fwiCache                        = &FWICache{}
	fwiFetchMu                      sync.Mutex
	fetchWeatherAndCalculateFWIFunc = FetchWeatherAndCalculateFWI
)

func (c *FWICache) GetFresh() (map[string]*FWIData, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	ttl := fwiCacheTTL
	if c.partial {
		ttl = time.Minute
	}
	if len(c.data) == 0 || time.Since(c.updatedAt) > ttl {
		return nil, false
	}
	return copyFWIMap(c.data), true
}

func (c *FWICache) GetAny() (map[string]*FWIData, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.data) == 0 {
		return nil, false
	}
	return copyFWIMap(c.data), true
}

func (c *FWICache) Set(data map[string]*FWIData) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.data = copyFWIMap(data)
	c.updatedAt = time.Now()
	c.partial = len(data) < len(ChileanMonitoringPoints)
	for _, value := range data {
		if value.Stale {
			c.partial = true
		}
	}
}

func copyFWIMap(data map[string]*FWIData) map[string]*FWIData {
	copied := make(map[string]*FWIData, len(data))
	for k, v := range data {
		if v == nil {
			continue
		}
		value := *v
		copied[k] = &value
	}
	return copied
}

// =============================================================================
// Wind Grid Cache - Wind data for fire locations
// =============================================================================

// =============================================================================
// FWI Calculation Functions
// =============================================================================

// Moisture conversion uses the CFFDRS reference coefficient 250*59.5/101
// consistently in FFMC and ISI, avoiding drift from rounding it to 147.2.
// CalculateFFMC calculates the Fine Fuel Moisture Code
// FFMC represents moisture content of litter and fine fuels
func CalculateFFMC(temp, rh, wind, rain, prevFFMC float64) float64 {
	// Convert previous FFMC to moisture content
	mo := (250.0 * 59.5 / 101.0) * (101.0 - prevFFMC) / (59.5 + prevFFMC)

	// Rain effect
	if rain > 0.5 {
		rf := rain - 0.5
		if mo <= 150.0 {
			mr := mo + 42.5*rf*math.Exp(-100.0/(251.0-mo))*(1.0-math.Exp(-6.93/rf))
			if mr > 250.0 {
				mr = 250.0
			}
			mo = mr
		} else {
			mr := mo + 42.5*rf*math.Exp(-100.0/(251.0-mo))*(1.0-math.Exp(-6.93/rf)) +
				0.0015*math.Pow(mo-150.0, 2)*math.Sqrt(rf)
			if mr > 250.0 {
				mr = 250.0
			}
			mo = mr
		}
	}

	// Equilibrium Moisture Content for drying
	ed := 0.942*math.Pow(rh, 0.679) + 11.0*math.Exp((rh-100.0)/10.0) +
		0.18*(21.1-temp)*(1.0-math.Exp(-0.115*rh))

	// Equilibrium Moisture Content for wetting
	ew := 0.618*math.Pow(rh, 0.753) + 10.0*math.Exp((rh-100.0)/10.0) +
		0.18*(21.1-temp)*(1.0-math.Exp(-0.115*rh))

	var m float64
	if mo > ed {
		// Drying
		ko := 0.424*(1.0-math.Pow(rh/100.0, 1.7)) + 0.0694*math.Sqrt(wind)*(1.0-math.Pow(rh/100.0, 8))
		kd := ko * 0.581 * math.Exp(0.0365*temp)
		m = ed + (mo-ed)*math.Pow(10.0, -kd)
	} else if mo < ew {
		// Wetting
		k1 := 0.424*(1.0-math.Pow((100.0-rh)/100.0, 1.7)) + 0.0694*math.Sqrt(wind)*(1.0-math.Pow((100.0-rh)/100.0, 8))
		kw := k1 * 0.581 * math.Exp(0.0365*temp)
		m = ew - (ew-mo)*math.Pow(10.0, -kw)
	} else {
		m = mo
	}

	// Convert moisture content back to FFMC
	ffmc := 59.5 * (250.0 - m) / ((250.0 * 59.5 / 101.0) + m)
	if ffmc > 101.0 {
		ffmc = 101.0
	}
	if ffmc < 0.0 {
		ffmc = 0.0
	}

	return ffmc
}

// CalculateDMC calculates the Duff Moisture Code
// DMC represents moisture content of loosely compacted organic layers
func CalculateDMC(temp, rh, rain, prevDMC float64, month int) float64 {
	return calculateDMCAtLatitude(temp, rh, rain, prevDMC, month, -40)
}

func calculateDMCAtLatitude(temp, rh, rain, prevDMC float64, month int, latitude float64) float64 {
	if month < 1 || month > 12 {
		return math.NaN()
	}
	factors := []float64{6.5, 7.5, 9, 12.8, 13.9, 13.9, 12.4, 10.9, 9.4, 8, 7, 6}
	switch {
	case latitude <= -30:
		factors = []float64{11.5, 10.5, 9.2, 7.9, 6.8, 6.2, 6.5, 7.4, 8.7, 10, 11.2, 11.8}
	case latitude <= -10:
		factors = []float64{10.1, 9.6, 9.1, 8.5, 8.1, 7.8, 7.9, 8.3, 8.9, 9.4, 9.9, 10.2}
	case latitude < 10:
		factors = []float64{9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9}
	case latitude < 30:
		factors = []float64{7.9, 8.4, 8.9, 9.5, 9.9, 10.2, 10.1, 9.7, 9.1, 8.6, 8.1, 7.8}
	}
	Le := factors[month-1]

	po := prevDMC

	// Rain effect
	if rain > 1.5 {
		re := 0.92*rain - 1.27
		mo := 20.0 + 280.0/math.Exp(0.023*po)
		var b float64
		if po <= 33.0 {
			b = 100.0 / (0.5 + 0.3*po)
		} else if po <= 65.0 {
			b = 14.0 - 1.3*math.Log(po)
		} else {
			b = 6.2*math.Log(po) - 17.2
		}
		mr := mo + 1000.0*re/(48.77+b*re)
		pr := 43.43 * (5.6348 - math.Log(mr-20.0))
		if pr < 0.0 {
			pr = 0.0
		}
		po = pr
	}

	// Temperature effect
	if temp > -1.1 {
		K := 1.894 * (temp + 1.1) * (100.0 - rh) * Le * 0.000001
		dmc := po + 100.0*K
		return dmc
	}

	return po
}

// CalculateDC calculates the Drought Code
// DC represents moisture content of deep compact organic layers
func CalculateDC(temp, rain, prevDC float64, month int) float64 {
	return calculateDCAtLatitude(temp, rain, prevDC, month, -40)
}

func calculateDCAtLatitude(temp, rain, prevDC float64, month int, latitude float64) float64 {
	if month < 1 || month > 12 {
		return math.NaN()
	}
	factors := []float64{-1.6, -1.6, -1.6, 0.9, 3.8, 5.8, 6.4, 5, 2.4, 0.4, -1.6, -1.6}
	if latitude <= -10 {
		factors = []float64{6.4, 5, 2.4, 0.4, -1.6, -1.6, -1.6, -1.6, -1.6, 0.9, 3.8, 5.8}
	}
	if latitude > -10 && latitude < 10 {
		factors = []float64{1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4}
	}

	Do := prevDC

	// Rain effect
	if rain > 2.8 {
		rd := 0.83*rain - 1.27
		Qo := 800.0 * math.Exp(-Do/400.0)
		Qr := Qo + 3.937*rd
		Dr := 400.0 * math.Log(800.0/Qr)
		if Dr < 0.0 {
			Dr = 0.0
		}
		Do = Dr
	}

	temp = math.Max(temp, -2.8)
	return Do + 0.5*math.Max(0, 0.36*(temp+2.8)+factors[month-1])
}

// CalculateISI calculates the Initial Spread Index
// ISI is a numeric rating of the expected rate of fire spread
func CalculateISI(ffmc, wind float64) float64 {
	m := (250.0 * 59.5 / 101.0) * (101.0 - ffmc) / (59.5 + ffmc)
	fW := math.Exp(0.05039 * wind)
	fF := 91.9 * math.Exp(-0.1386*m) * (1.0 + math.Pow(m, 5.31)/(4.93*1e7))
	isi := 0.208 * fW * fF
	return isi
}

// CalculateBUI calculates the Buildup Index
// BUI is a numeric rating of the total amount of fuel available for combustion
func CalculateBUI(dmc, dc float64) float64 {
	if dmc == 0 && dc == 0 {
		return 0
	}
	var bui float64
	if dmc <= 0.4*dc {
		bui = 0.8 * dmc * dc / (dmc + 0.4*dc)
	} else {
		bui = dmc - (1.0-0.8*dc/(dmc+0.4*dc))*(0.92+(math.Pow(0.0114*dmc, 1.7)))
	}
	if bui < 0.0 {
		bui = 0.0
	}
	return bui
}

// CalculateFWI calculates the Fire Weather Index
// FWI is a numeric rating of fire intensity
func CalculateFWI(isi, bui float64) float64 {
	var fD float64
	if bui <= 80.0 {
		fD = 0.626*math.Pow(bui, 0.809) + 2.0
	} else {
		fD = 1000.0 / (25.0 + 108.64*math.Exp(-0.023*bui))
	}

	B := 0.1 * isi * fD

	var fwi float64
	if B > 1.0 {
		fwi = math.Exp(2.72 * math.Pow(0.434*math.Log(B), 0.647))
	} else {
		fwi = B
	}

	return fwi
}

// GetDangerClass returns the danger class based on FWI value
func GetDangerClass(fwi float64) (string, string, string) {
	switch {
	case fwi < 5:
		return "Bajo", "#22c55e", "Índice meteorológico bajo"
	case fwi < 12:
		return "Moderado", "#eab308", "Índice meteorológico moderado"
	case fwi < 21:
		return "Alto", "#f97316", "Índice meteorológico alto"
	case fwi < 38:
		return "Muy Alto", "#ef4444", "Índice meteorológico muy alto"
	default:
		return "Extremo", "#dc2626", "Índice meteorológico extremo"
	}
}

// =============================================================================
// Weather Data Fetching
// =============================================================================

// =============================================================================
// FWI for Multiple Chilean Locations
// =============================================================================

var ChileanMonitoringPoints = []struct {
	Name string
	Lat  float64
	Lon  float64
}{
	{"Arica", -18.48, -70.31},
	{"Iquique", -20.21, -70.14},
	{"Antofagasta", -23.65, -70.40},
	{"Copiapo", -27.37, -70.33},
	{"La Serena", -29.90, -71.25},
	{"Valparaiso", -33.05, -71.62},
	{"Santiago", -33.45, -70.65},
	{"Rancagua", -34.17, -70.74},
	{"Talca", -35.43, -71.67},
	{"Chillan", -36.61, -72.10},
	{"Concepcion", -36.83, -73.05},
	{"Temuco", -38.74, -72.60},
	{"Valdivia", -39.81, -73.24},
	{"Puerto Montt", -41.47, -72.94},
	{"Coyhaique", -45.57, -72.07},
	{"Punta Arenas", -53.16, -70.91},
}

// FetchAllFWI fetches FWI for all monitoring points with a short shared cache.
func FetchAllFWI() (map[string]*FWIData, error) {
	if cached, ok := fwiCache.GetFresh(); ok {
		return cached, nil
	}

	fwiFetchMu.Lock()
	defer fwiFetchMu.Unlock()

	if cached, ok := fwiCache.GetFresh(); ok {
		return cached, nil
	}

	stale, _ := fwiCache.GetAny()
	results, err := fetchAllFWIUncached()
	merged := copyFWIMap(stale)
	for _, previous := range merged {
		previous.Stale = true
	}
	for location, value := range results {
		value.Stale = false
		merged[location] = value
	}
	if len(merged) == 0 {
		return nil, err
	}
	fwiCache.Set(merged)
	return copyFWIMap(merged), nil
}

func fetchAllFWIUncached() (map[string]*FWIData, error) {
	results := make(map[string]*FWIData)
	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)

	for _, point := range ChileanMonitoringPoints {
		wg.Add(1)
		go func(name string, lat, lon float64) {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			fwi, err := fetchWeatherAndCalculateFWIFunc(lat, lon)
			if err != nil {
				log.Printf("FWI fetch error for %s: %v", name, err)
				return
			}
			fwi.Location = name
			mu.Lock()
			results[name] = fwi
			mu.Unlock()
		}(point.Name, point.Lat, point.Lon)
	}

	wg.Wait()
	if len(results) == 0 {
		return nil, fmt.Errorf("no FWI data available")
	}
	return results, nil
}

// =============================================================================
// HTTP Handler
// =============================================================================

func getFWIHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	// Check for specific location
	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")

	if lat != "" || lon != "" {
		if lat == "" || lon == "" {
			http.Error(w, "lat and lon must be provided together", http.StatusBadRequest)
			return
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

		fwi, err := fetchWeatherFWI(r.Context(), latF, lonF, time.Now())
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		json.NewEncoder(w).Encode(fwi)
		return
	}

	// Return all Chilean monitoring points
	results, err := requestAllFWI(r.Context())
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}

	json.NewEncoder(w).Encode(results)
}

var fwiRequestMu sync.Mutex
var fwiInFlight chan struct{}

// Browser disconnects cancel waiting without starting duplicate provider refreshes.
func requestAllFWI(ctx context.Context) (map[string]*FWIData, error) {
	if data, ok := fwiCache.GetFresh(); ok {
		return data, nil
	}
	fwiRequestMu.Lock()
	if fwiInFlight == nil {
		fwiInFlight = make(chan struct{})
		go func() {
			FetchAllFWI()
			fwiRequestMu.Lock()
			close(fwiInFlight)
			fwiInFlight = nil
			fwiRequestMu.Unlock()
		}()
	}
	done := fwiInFlight
	fwiRequestMu.Unlock()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(55 * time.Second):
		return nil, fmt.Errorf("weather refresh still in progress; retry shortly")
	case <-done:
		if data, ok := fwiCache.GetAny(); ok {
			return data, nil
		}
		return nil, fmt.Errorf("no complete weather history available")
	}
}
