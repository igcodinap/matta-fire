package main

// =============================================================================
// Known heat sources: places where satellites see heat that is not a forest fire
// =============================================================================
//
// NASA FIRMS near-real-time data has no "type" column, so on its own the app
// cannot tell a copper smelter or a volcano from a fire. The research behind
// /research/eda-inicial/ labelled 24 years of the FIRMS archive (Chile, 2000-11
// to 2024-06): industry, repeated points, volcanoes, bare desert and sea. That
// knowledge ships as a list of ~1 km grid cells keyed exactly like GetGridID,
// generated into known_sources_gen.go by scripts/build_known_sources.py.
//
// Detections in these cells are labelled, never hidden: a real fire can start
// next to a factory. They are left out of the severity ranking and of saved-place
// alerts.

// KnownSource describes one ~1 km cell of the known-sources mask.
type KnownSource struct {
	Kind      string // one of the Known* constants below
	Days      int    // distinct days with non-fire detections in this cell in the archive
	FirstYear int    // calendar year of the first such detection
	LastYear  int    // calendar year of the last such detection
	Name      string // only names the research itself states; empty otherwise
}

// Kinds, as labelled in the research notebook (limpieza-focos.ipynb).
const (
	KnownIndustry = "fuente_fija"    // FIRMS marks it as a static land source: mostly smelters and plants
	KnownRepeated = "punto_fijo"     // heat on 50 or more days in the same ~1 km point
	KnownVolcano  = "volcan"         // FIRMS volcano, or vegetation next to an erupting volcano
	KnownDesert   = "sin_vegetacion" // north of -30 with 1% or less vegetation within ~1 km
	KnownSea      = "mar"            // FIRMS offshore detection
)

// tagKnownSource fills the known-source fields of a detection from its grid cell.
func tagKnownSource(p *Properties) {
	p.KnownSource, p.KnownSourceName = "", ""
	p.KnownSourceDays, p.KnownSourceFirstYear, p.KnownSourceLastYear = 0, 0, 0
	source, ok := knownSources[GetGridID(p.Latitude, p.Longitude)]
	if !ok {
		return
	}
	p.KnownSource = source.Kind
	p.KnownSourceName = source.Name
	p.KnownSourceDays = source.Days
	p.KnownSourceFirstYear = source.FirstYear
	p.KnownSourceLastYear = source.LastYear
}
