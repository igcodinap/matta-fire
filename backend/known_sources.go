package main

import "fmt"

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
// alerts. The high-FRP alert still fires for them, with the label in the message.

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

var knownSourceLabels = map[string]string{
	KnownIndustry: "una fuente industrial conocida",
	KnownRepeated: "un punto de calor repetido",
	KnownVolcano:  "un volcán",
	KnownDesert:   "una zona sin vegetación",
	KnownSea:      "un punto en el mar",
}

// knownSourceLabel is the plain-language name of a kind, for alert messages.
func knownSourceLabel(kind string) string {
	if label, ok := knownSourceLabels[kind]; ok {
		return label
	}
	return "una fuente de calor conocida"
}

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

// highFRPAlert builds the alert for a new, intense detection in Chile, or reports
// that the detection does not warrant one.
func highFRPAlert(f Feature) (FireAlert, bool) {
	p := f.Properties
	if p.Country != "Chile" || p.FRP < 50 {
		return FireAlert{}, false
	}
	location := p.RegionName
	if location == "" {
		location = "Chile"
	}
	message := fmt.Sprintf("Incendio de alta intensidad detectado en %s (FRP %.0f MW)", location, p.FRP)
	if p.KnownSource != "" {
		place := knownSourceLabel(p.KnownSource)
		if p.KnownSourceName != "" {
			place = p.KnownSourceName
		}
		message = fmt.Sprintf("Calor intenso en %s, %s (FRP %.0f MW). Es una fuente de calor conocida y probablemente no es un incendio forestal. Si ve humo o fuego cerca, llame al 132.", place, location, p.FRP)
	}
	return FireAlert{Feature: f, AlertType: "high_frp", Message: message}, true
}
