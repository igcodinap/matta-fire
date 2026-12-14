package main

import "time"

// GeoJSON Feature Collection structure
type FeatureCollection struct {
	Type     string    `json:"type"`
	Features []Feature `json:"features"`
	Metadata *Metadata `json:"metadata,omitempty"`
}

// Metadata for the collection
type Metadata struct {
	TotalCount             int        `json:"total_count"`
	Sources                []string   `json:"sources"`
	LastUpdated            time.Time  `json:"last_updated"`
	BoundingBox            []float64  `json:"bounding_box"` // [west, south, east, north]
	FetchedAt              time.Time  `json:"fetched_at"`
	RefreshIntervalSeconds int        `json:"refresh_interval_seconds"`
	SourceNotice           string     `json:"source_notice"`
	OfficialNotice         string     `json:"official_notice"`
	Partial                bool       `json:"partial"`
	AvailableDays          int        `json:"available_days"`
	LatestObservation      *time.Time `json:"latest_observation,omitempty"`
}

// GeoJSON Feature
type Feature struct {
	Type       string     `json:"type"`
	Geometry   Geometry   `json:"geometry"`
	Properties Properties `json:"properties"`
}

// GeoJSON Geometry (Point for fire locations)
type Geometry struct {
	Type        string    `json:"type"`
	Coordinates []float64 `json:"coordinates"` // [longitude, latitude]
}

// Fire properties from NASA FIRMS
type Properties struct {
	Latitude   float64 `json:"latitude"`
	Longitude  float64 `json:"longitude"`
	Brightness float64 `json:"brightness"`
	Scan       float64 `json:"scan"`
	Track      float64 `json:"track"`
	AcqDate    string  `json:"acq_date"`
	AcqTime    string  `json:"acq_time"`
	Satellite  string  `json:"satellite"`
	Instrument string  `json:"instrument"`
	Confidence string  `json:"confidence"`
	Version    string  `json:"version"`
	BrightT31  float64 `json:"bright_t31"`
	FRP        float64 `json:"frp"` // Fire Radiative Power
	DayNight   string  `json:"daynight"`
	// Computed fields
	Timestamp       int64      `json:"timestamp"`      // Unix timestamp for time slider
	ObservedAt      time.Time  `json:"observed_at"`    // When fire was observed (UTC)
	Region          string     `json:"region"`         // Chilean region name
	RegionName      string     `json:"region_name"`    // Human-readable region or area name
	Country         string     `json:"country"`        // Chile, Argentina, or Fuera de Chile
	Intensity       string     `json:"intensity"`      // low, medium, high, extreme
	WindSpeed       float64    `json:"wind_speed"`     // km/h at the nearby reference point
	WindDirection   float64    `json:"wind_direction"` // degrees (0=N, 90=E, 180=S, 270=W)
	WindAvailable   bool       `json:"wind_available"`
	WindLocation    string     `json:"wind_location,omitempty"`
	WindDistanceKM  float64    `json:"wind_distance_km,omitempty"`
	WindObservedAt  *time.Time `json:"wind_observed_at,omitempty"`
	ConfidenceLevel string     `json:"confidence_level"`
	// Fire history fields (from deduplication)
	GridID         string  `json:"grid_id"`         // 0.01-degree grid cell ID
	DetectionCount int     `json:"detection_count"` // Unique observations in the retained window
	Severity       string  `json:"severity"`        // minor, moderate, significant, major
	FirstSeen      string  `json:"first_seen"`      // When fire was first detected
	Duration       string  `json:"duration"`        // Human-readable duration
	MaxFRP         float64 `json:"max_frp"`         // Peak intensity recorded
	// Known non-fire heat source in this ~1 km cell (see known_sources.go)
	KnownSource          string `json:"known_source,omitempty"` // fuente_fija, punto_fijo, volcan, sin_vegetacion, mar
	KnownSourceName      string `json:"known_source_name,omitempty"`
	KnownSourceDays      int    `json:"known_source_days,omitempty"`
	KnownSourceFirstYear int    `json:"known_source_first_year,omitempty"`
	KnownSourceLastYear  int    `json:"known_source_last_year,omitempty"`
	// Days with VIIRS heat in this cell over the last 10 days, set only when it
	// looks like a permanent source (see recent_heat.go). Informational only.
	RecentHeatDays int `json:"recent_heat_days,omitempty"`
}

// API Response types for Huma
type FiresOutput struct {
	Body FeatureCollection
}

type FiresInput struct {
	// Filter parameters
	Source     string  `query:"source" doc:"Satellite source: all, VIIRS_NOAA20, VIIRS_NOAA21, MODIS (VIIRS_SNPP for legacy data)" default:"all"`
	Confidence string  `query:"confidence" doc:"Confidence level: all, low, nominal, high" default:"all"`
	Intensity  string  `query:"intensity" doc:"Intensity level: all, low, medium, high, extreme" default:"all"`
	MinFRP     float64 `query:"min_frp" doc:"Minimum Fire Radiative Power" default:"0"`
	MaxFRP     float64 `query:"max_frp" doc:"Maximum Fire Radiative Power" default:"0"`
	DayNight   string  `query:"daynight" doc:"Day or night: all, D, N" default:"all"`
	Region     string  `query:"region" doc:"Chilean region code" default:"all"`
	Days       int     `query:"days" doc:"Rolling days of observations (1-2)" default:"2" minimum:"1" maximum:"2"`
	FromTS     int64   `query:"from_ts" doc:"Minimum timestamp (Unix seconds)" default:"0"`
	ToTS       int64   `query:"to_ts" doc:"Maximum timestamp (Unix seconds)" default:"0"`
	ChileOnly  bool    `query:"chile_only" doc:"Filter to Chile only" default:"false"`
	// Known heat sources (industry, volcanoes, desert, sea) are included unless excluded.
	ExcludeKnown bool `query:"exclude_known" doc:"Leave out detections at known non-fire heat sources" default:"false"`
}

type HealthOutput struct {
	Body HealthStatus
}

type SourceHealth struct {
	Status            string     `json:"status" doc:"Last fetch result: pending, ok, empty or failed"`
	LastSuccessAt     *time.Time `json:"last_success_at,omitempty"`
	LatestObservation *time.Time `json:"latest_observation,omitempty"`
}

type HealthStatus struct {
	Status                string                  `json:"status"`
	Providers             map[string]string       `json:"providers"`
	LatestObservation     *time.Time              `json:"latest_observation,omitempty"`
	ObservationAgeSeconds *int64                  `json:"observation_age_seconds,omitempty"`
	FireCount             int                     `json:"fire_count"`
	LastUpdated           string                  `json:"last_updated"`
	Sources               map[string]int          `json:"sources"` // Count per satellite
	SourceHealth          map[string]SourceHealth `json:"source_health"`
	RefreshRate           string                  `json:"refresh_rate"`
	NextRefresh           string                  `json:"next_refresh"`
	LastError             string                  `json:"last_error,omitempty"`
	LastErrorAt           string                  `json:"last_error_at,omitempty"`
}

type ExportInput struct {
	Format string `query:"format" doc:"Export format: geojson, csv" default:"geojson"`
}

type ExportOutput struct {
	Body []byte
}

// WebSocket message types
type WSMessage struct {
	Type    string      `json:"type"` // update, ping
	Payload interface{} `json:"payload"`
}

// Chilean regions for filtering (with realistic polygon boundaries from OSM data)
var ChileanRegions = map[string]struct {
	Name    string
	Bbox    []float64   // [west, south, east, north] - kept for backward compatibility
	Polygon [][]float64 // [[lon1, lat1], [lon2, lat2], ...] - actual region boundary
}{
	"XV":   {Name: "Arica y Parinacota", Bbox: []float64{-70.5, -19.5, -68.5, -17.5}, Polygon: [][]float64{{-68.9502, -18.9367}, {-69.1599, -19.1048}, {-69.8865, -19.0347}, {-70.2853, -19.2293}, {-70.3774, -18.3516}, {-69.8605, -18.1705}, {-69.7547, -17.9893}, {-69.7963, -17.6459}, {-69.4685, -17.4984}, {-69.2808, -17.9694}, {-69.0570, -18.0612}, {-69.1424, -18.1605}, {-68.9502, -18.9367}}},
	"I":    {Name: "Tarapacá", Bbox: []float64{-70.5, -21.5, -68.0, -19.0}, Polygon: [][]float64{{-70.1376, -20.1927}, {-70.2853, -19.2293}, {-69.9538, -19.0517}, {-69.4255, -19.0247}, {-69.3024, -19.1322}, {-68.9502, -18.9367}, {-68.4049, -19.4162}, {-68.6900, -19.7507}, {-68.5282, -19.8455}, {-68.5513, -20.0217}, {-68.7739, -20.1297}, {-68.6605, -20.3190}, {-68.7388, -20.4568}, {-68.4505, -20.6477}, {-68.5528, -20.7284}, {-68.5358, -21.0647}, {-69.3131, -21.3982}, {-69.5514, -21.6301}, {-69.6665, -21.4632}, {-70.0877, -21.3772}, {-70.2069, -20.8107}, {-70.1376, -20.1927}}},
	"II":   {Name: "Antofagasta", Bbox: []float64{-70.5, -26.5, -67.0, -21.0}, Polygon: [][]float64{{-68.5455, -25.2989}, {-68.9842, -25.3755}, {-69.0982, -25.8018}, {-69.5030, -25.9487}, {-70.2943, -25.8973}, {-70.6573, -26.0610}, {-70.7363, -25.8221}, {-70.4344, -25.2566}, {-70.5802, -24.5516}, {-70.3924, -23.5796}, {-70.6155, -23.5080}, {-70.5822, -23.1049}, {-70.2889, -22.9101}, {-70.0581, -21.4302}, {-69.6665, -21.4632}, {-69.5514, -21.6301}, {-68.4125, -20.9345}, {-67.9392, -22.1079}, {-67.8832, -22.8321}, {-67.1803, -22.8142}, {-66.9902, -23.0000}, {-67.3226, -24.0342}, {-68.2458, -24.3959}, {-68.5017, -24.6167}, {-68.5681, -24.7955}, {-68.3433, -25.1106}, {-68.5455, -25.2989}}},
	"III":  {Name: "Atacama", Bbox: []float64{-71.5, -29.5, -68.0, -26.0}, Polygon: [][]float64{{-68.5455, -25.2989}, {-68.3811, -26.1779}, {-68.5574, -26.2865}, {-68.5880, -26.4921}, {-68.2632, -26.9183}, {-68.2939, -27.0380}, {-68.8587, -27.1913}, {-69.1214, -27.8984}, {-69.6495, -28.3963}, {-69.7917, -29.1347}, {-70.0160, -29.3191}, {-69.9516, -29.5010}, {-70.4592, -29.3819}, {-70.5537, -29.0442}, {-70.9071, -29.1305}, {-71.0598, -29.3566}, {-71.2039, -29.1856}, {-71.4975, -29.1832}, {-71.5171, -28.9078}, {-71.1602, -28.3583}, {-71.0318, -27.6588}, {-70.8996, -27.6229}, {-70.9734, -27.1686}, {-70.7914, -27.0033}, {-70.6573, -26.0610}, {-70.2943, -25.8973}, {-69.5235, -25.9511}, {-69.2459, -25.8593}, {-69.0982, -25.8018}, {-68.9842, -25.3755}, {-68.5455, -25.2989}}},
	"IV":   {Name: "Coquimbo", Bbox: []float64{-72.0, -32.5, -69.5, -29.0}, Polygon: [][]float64{{-71.6587, -31.0816}, {-71.6813, -30.3526}, {-71.3888, -30.1770}, {-71.4168, -29.9993}, {-71.2731, -29.8936}, {-71.3267, -29.3466}, {-71.4975, -29.1832}, {-71.2039, -29.1856}, {-71.0598, -29.3566}, {-70.9071, -29.1305}, {-70.5537, -29.0442}, {-70.4592, -29.3819}, {-69.9516, -29.5010}, {-69.8772, -29.8617}, {-69.9638, -30.0883}, {-69.8091, -30.1536}, {-69.9551, -30.3857}, {-70.1543, -30.3465}, {-70.2695, -31.0438}, {-70.4870, -31.1162}, {-70.5692, -31.4728}, {-70.4545, -31.8492}, {-70.2094, -31.9601}, {-70.3876, -32.0458}, {-70.3206, -32.2692}, {-70.7381, -32.0213}, {-71.5415, -32.1774}, {-71.6587, -31.0816}}},
	"V":    {Name: "Valparaíso", Bbox: []float64{-72.0, -34.0, -70.0, -32.0}, Polygon: [][]float64{{-71.5415, -32.1774}, {-70.7015, -32.0328}, {-70.2251, -32.3225}, {-69.9914, -32.9119}, {-70.2442, -33.1876}, {-70.6038, -32.9423}, {-71.0161, -32.9777}, {-71.0043, -33.1979}, {-71.2153, -33.2344}, {-71.3428, -33.4151}, {-71.3624, -33.7583}, {-71.5526, -33.7713}, {-71.7225, -33.9561}, {-71.8300, -33.8621}, {-71.6046, -33.5278}, {-71.7338, -33.0910}, {-71.5564, -33.0142}, {-71.4312, -32.6416}, {-71.4075, -32.3930}, {-71.5415, -32.1774}}},
	"RM":   {Name: "Metropolitana", Bbox: []float64{-71.5, -34.5, -69.5, -33.0}, Polygon: [][]float64{{-70.6599, -32.9536}, {-70.2441, -33.1876}, {-70.0937, -33.0514}, {-70.0017, -33.3228}, {-69.7999, -33.2881}, {-69.9059, -33.9635}, {-69.8066, -34.2481}, {-70.0512, -34.2809}, {-70.4414, -33.8513}, {-70.7954, -33.9317}, {-71.0716, -34.1842}, {-71.7112, -33.9670}, {-71.5526, -33.7713}, {-71.3624, -33.7583}, {-71.3428, -33.4151}, {-71.2153, -33.2344}, {-71.0043, -33.1979}, {-71.0191, -32.9801}, {-70.6599, -32.9536}}},
	"VI":   {Name: "O'Higgins", Bbox: []float64{-72.0, -35.0, -70.0, -34.0}, Polygon: [][]float64{{-72.0004, -34.1696}, {-71.8323, -33.9048}, {-71.0716, -34.1842}, {-70.7954, -33.9317}, {-70.4414, -33.8513}, {-70.3403, -34.0532}, {-70.1703, -34.0483}, {-70.0092, -34.3944}, {-70.3650, -35.0053}, {-71.1349, -34.7864}, {-71.6972, -34.9340}, {-72.0560, -34.6871}, {-72.0004, -34.1696}}},
	"VII":  {Name: "Maule", Bbox: []float64{-72.5, -36.5, -70.0, -35.0}, Polygon: [][]float64{{-72.0343, -34.6873}, {-71.6972, -34.9340}, {-71.1349, -34.7864}, {-70.3650, -35.0053}, {-70.3781, -35.1733}, {-70.5821, -35.2730}, {-70.4179, -35.3530}, {-70.3713, -36.0434}, {-70.7056, -36.2720}, {-70.7155, -36.4279}, {-70.9738, -36.5024}, {-71.1128, -36.3619}, {-71.3302, -36.5421}, {-72.1027, -36.1235}, {-72.1519, -36.2474}, {-72.3725, -36.2572}, {-72.4931, -36.0721}, {-72.7781, -36.0140}, {-72.5680, -35.7986}, {-72.6182, -35.5603}, {-72.1984, -35.1005}, {-72.0343, -34.6873}}},
	"XVI":  {Name: "Ñuble", Bbox: []float64{-72.5, -37.5, -71.0, -36.0}, Polygon: [][]float64{{-72.3486, -36.9453}, {-72.6483, -36.9184}, {-72.6026, -36.7201}, {-72.8825, -36.4454}, {-72.7657, -36.0057}, {-72.3587, -36.1574}, {-72.3725, -36.2572}, {-72.1519, -36.2474}, {-72.1027, -36.1235}, {-71.3302, -36.5421}, {-71.0592, -36.3876}, {-71.0074, -36.6829}, {-71.1128, -36.6796}, {-71.1798, -36.8435}, {-71.0880, -36.9394}, {-71.2041, -36.9749}, {-71.0962, -37.1096}, {-71.5115, -37.0047}, {-71.5561, -37.1306}, {-72.2744, -37.1948}, {-72.1822, -37.0468}, {-72.3486, -36.9453}}},
	"VIII": {Name: "Biobío", Bbox: []float64{-73.5, -38.5, -71.0, -36.5}, Polygon: [][]float64{{-73.2761, -38.2969}, {-73.2746, -38.4901}, {-73.3652, -38.4035}, {-73.5173, -38.4812}, {-73.4545, -38.0818}, {-73.6803, -37.6297}, {-73.5891, -37.5041}, {-73.6570, -37.2300}, {-73.1905, -37.1680}, {-73.2176, -36.7821}, {-73.1190, -36.6171}, {-72.9920, -36.7326}, {-72.8990, -36.4478}, {-72.6026, -36.7201}, {-72.6483, -36.9184}, {-72.1958, -37.0264}, {-72.2744, -37.1948}, {-71.5561, -37.1306}, {-71.5115, -37.0047}, {-71.0962, -37.1096}, {-71.2179, -37.2726}, {-71.1180, -37.4915}, {-71.2114, -37.6892}, {-70.9918, -38.1114}, {-71.3788, -38.0860}, {-71.6435, -38.3140}, {-71.7531, -38.0357}, {-72.1045, -37.9921}, {-72.4002, -37.8426}, {-72.4930, -37.6465}, {-72.8514, -37.5904}, {-73.1165, -37.6952}, {-73.0241, -37.8077}, {-73.2061, -38.0507}, {-73.0768, -38.1705}, {-73.2761, -38.2969}}},
	"IX":   {Name: "La Araucanía", Bbox: []float64{-73.5, -39.5, -71.0, -38.0}, Polygon: [][]float64{{-72.7758, -37.5952}, {-72.4930, -37.6465}, {-72.4002, -37.8426}, {-72.1045, -37.9921}, {-71.7531, -38.0357}, {-71.6435, -38.3140}, {-71.3788, -38.0860}, {-70.9956, -38.1707}, {-70.9838, -38.4293}, {-70.8274, -38.5955}, {-70.9251, -38.7635}, {-71.4268, -38.9228}, {-71.3737, -39.2824}, {-71.5065, -39.6352}, {-71.9225, -39.4211}, {-72.2152, -39.5311}, {-72.8851, -39.4154}, {-72.8582, -39.2882}, {-73.2426, -39.3903}, {-73.5173, -38.4812}, {-73.3652, -38.4035}, {-73.2746, -38.4901}, {-73.3236, -38.3363}, {-73.0768, -38.1705}, {-73.2061, -38.0507}, {-73.0241, -37.8077}, {-73.0741, -37.6293}, {-72.7758, -37.5952}}},
	"XIV":  {Name: "Los Ríos", Bbox: []float64{-73.5, -40.5, -71.5, -39.0}, Polygon: [][]float64{{-72.1164, -39.5097}, {-71.9395, -39.4202}, {-71.7188, -39.4936}, {-71.5921, -39.9124}, {-71.6744, -40.1054}, {-71.8271, -40.0911}, {-71.6569, -40.3642}, {-71.9714, -40.6344}, {-72.6073, -40.6810}, {-73.0798, -40.3452}, {-73.7147, -40.2453}, {-73.6789, -39.9658}, {-73.4684, -39.8517}, {-73.1452, -39.9175}, {-73.2615, -39.8594}, {-73.1840, -39.6880}, {-73.4031, -39.8694}, {-73.2426, -39.3903}, {-72.8582, -39.2882}, {-72.8851, -39.4154}, {-72.1164, -39.5097}}},
	"X":    {Name: "Los Lagos", Bbox: []float64{-74.0, -44.0, -71.0, -40.0}, Polygon: [][]float64{{-72.8503, -41.4957}, {-73.1603, -41.7910}, {-73.7402, -41.7429}, {-73.4128, -41.5101}, {-73.7743, -41.5636}, {-73.9194, -41.1442}, {-73.7147, -40.2453}, {-72.6073, -40.6810}, {-71.8366, -40.5941}, {-71.7276, -42.1169}, {-72.1753, -42.1420}, {-72.0105, -42.4884}, {-72.1787, -42.6956}, {-71.7297, -43.1986}, {-71.9302, -43.4571}, {-71.5812, -43.6518}, {-71.7370, -44.0670}, {-72.3330, -43.6747}, {-73.0470, -43.7380}, {-72.8851, -43.6036}, {-73.0627, -43.3228}, {-72.7281, -43.0696}, {-72.8168, -42.5236}, {-72.5070, -42.5715}, {-72.8350, -42.2976}, {-72.5882, -42.1880}, {-72.4035, -42.4866}, {-72.3757, -42.2587}, {-72.4266, -41.9781}, {-72.8773, -41.9146}, {-72.3250, -41.6476}, {-72.2771, -41.3906}, {-72.5701, -41.7154}, {-72.8503, -41.4957}}},
	"XI":   {Name: "Aysén", Bbox: []float64{-75.5, -49.0, -71.0, -43.5}, Polygon: [][]float64{{-74.4316, -47.7234}, {-74.6876, -47.7030}, {-74.5038, -47.5144}, {-74.2153, -47.7274}, {-73.9550, -47.5915}, {-74.4861, -47.4176}, {-73.9691, -47.0949}, {-74.1954, -47.1145}, {-74.0047, -46.9614}, {-74.2197, -46.7569}, {-74.9680, -46.7417}, {-74.9166, -46.4397}, {-75.5764, -46.7907}, {-75.3455, -46.7188}, {-75.3140, -46.9341}, {-75.6392, -46.6793}, {-74.7444, -46.2143}, {-74.6844, -45.9763}, {-75.0149, -46.1123}, {-75.0558, -45.8664}, {-74.5241, -45.8392}, {-74.4239, -46.0338}, {-74.4296, -45.8008}, {-74.0736, -45.8171}, {-74.2315, -46.1411}, {-74.0030, -45.9874}, {-73.9823, -46.1466}, {-74.4373, -46.1999}, {-73.8276, -46.3486}, {-73.8626, -46.1342}, {-73.8636, -46.5897}, {-73.4219, -46.3168}, {-73.3162, -45.8995}, {-73.0265, -45.8723}, {-73.5199, -45.8482}, {-73.2752, -45.6118}, {-73.5645, -45.7795}, {-73.2851, -45.3179}, {-72.7984, -45.4321}, {-73.5099, -45.1977}, {-72.5815, -44.5029}, {-73.2711, -44.1852}, {-72.7978, -43.8182}, {-73.0335, -43.7246}, {-72.3330, -43.6747}, {-71.8076, -43.9549}, {-71.7944, -44.4146}, {-71.1289, -44.4711}, {-71.2765, -44.8100}, {-72.0641, -44.7574}, {-71.3208, -45.2907}, {-71.7604, -45.5563}, {-71.6162, -45.9743}, {-71.9141, -46.1384}, {-71.6478, -46.6883}, {-71.9558, -46.8152}, {-71.8645, -47.2257}, {-72.5006, -47.7523}, {-72.2280, -48.3185}, {-72.5800, -48.4866}, {-72.5300, -48.7962}, {-73.1428, -49.2117}, {-74.2435, -48.7179}, {-74.3598, -48.5869}, {-73.8380, -48.4054}, {-74.5959, -47.9824}, {-73.2681, -48.2432}, {-73.6194, -47.8881}, {-73.2033, -47.9584}, {-73.6810, -47.7598}, {-73.6443, -47.5388}, {-73.8699, -47.8265}, {-74.4316, -47.7234}}},
	"XII":  {Name: "Magallanes", Bbox: []float64{-75.5, -56.0, -66.5, -49.0}, Polygon: [][]float64{{-71.8746, -53.6826}, {-72.4777, -53.3940}, {-71.8696, -53.2259}, {-71.7695, -53.4397}, {-72.0049, -53.5667}, {-71.8210, -53.5223}, {-71.7435, -53.2132}, {-71.1192, -52.9124}, {-71.5596, -52.5627}, {-72.8376, -52.5400}, {-72.9634, -52.7116}, {-72.6723, -52.6804}, {-73.1247, -53.1121}, {-73.4458, -53.0232}, {-73.1654, -52.9054}, {-73.5702, -52.8177}, {-73.2601, -52.8062}, {-73.3727, -52.5681}, {-73.7218, -52.7548}, {-73.5177, -52.4849}, {-73.7341, -52.0453}, {-73.3654, -52.2210}, {-72.9969, -52.0643}, {-73.1286, -52.2244}, {-72.9270, -52.2841}, {-72.8063, -51.9395}, {-72.5433, -52.2141}, {-72.9455, -52.4945}, {-72.5583, -52.4822}, {-72.6597, -51.9443}, {-72.4559, -51.7714}, {-73.2428, -51.4599}, {-72.5295, -51.7412}, {-73.2996, -51.5823}, {-73.0007, -51.7818}, {-73.1983, -51.8948}, {-72.9117, -51.8526}, {-73.2305, -52.0983}, {-73.3705, -51.6730}, {-73.2701, -52.1615}, {-73.5657, -52.0178}, {-73.5021, -51.7017}, {-73.9193, -51.6229}, {-73.8931, -51.3684}, {-73.5929, -51.6093}, {-73.6877, -51.1990}, {-74.1120, -51.1941}, {-74.0339, -50.9912}, {-74.2452, -50.9627}, {-73.6706, -50.9335}, {-73.8734, -50.8309}, {-73.4685, -50.6775}, {-73.7458, -50.5345}, {-73.5692, -50.4313}, {-74.0288, -50.8426}, {-74.2839, -50.4880}, {-73.8849, -50.5556}, {-74.1369, -50.4378}, {-73.9998, -50.3659}, {-74.7053, -50.2028}, {-74.4276, -50.0212}, {-73.9704, -50.2797}, {-74.3564, -49.9744}, {-73.8254, -49.9188}, {-74.3226, -49.8829}, {-74.0358, -49.7636}, {-74.3060, -49.6426}, {-73.7380, -49.6496}, {-74.0728, -49.5057}, {-74.0369, -49.2697}, {-73.7897, -49.3449}, {-74.0268, -49.2138}, {-74.1515, -49.5357}, {-74.3909, -49.3886}, {-74.3239, -48.7047}, {-73.0678, -49.2685}, {-73.5215, -50.1536}, {-73.2003, -50.8114}, {-72.2856, -50.6599}, {-72.4414, -51.5853}, {-72.0102, -51.9774}, {-69.9955, -52.0007}, {-68.4186, -52.3325}, {-69.2293, -52.1994}, {-69.6706, -52.5384}, {-70.8603, -52.7285}, {-70.9734, -53.7818}, {-71.8746, -53.6826}}},
}

type SatelliteSource struct {
	ID   string
	Name string
}

// The live feed and the recent heat lookback use the same VIIRS sources.
var viirsSources = []SatelliteSource{
	{ID: "VIIRS_NOAA20_NRT", Name: "VIIRS NOAA-20"},
	{ID: "VIIRS_NOAA21_NRT", Name: "VIIRS NOAA-21"},
}

var SatelliteSources = append(viirsSources, SatelliteSource{ID: "MODIS_NRT", Name: "MODIS"})
