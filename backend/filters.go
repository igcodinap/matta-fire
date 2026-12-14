package main

import (
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"
)

func normalizeSource(value string) string {
	key := strings.ToUpper(value)
	key = strings.NewReplacer("_", "", "-", "", " ", "").Replace(key)
	key = strings.TrimSuffix(key, "NRT")
	switch key {
	case "", "ALL":
		return "all"
	case "VIIRSNOAA20", "NOAA20":
		return "VIIRS_NOAA20"
	case "VIIRSNOAA21", "NOAA21":
		return "VIIRS_NOAA21"
	case "VIIRSSNPP", "VIIRSSUOMINPP", "SNPP", "SUOMINPP", "SUOMI":
		return "VIIRS_SNPP"
	case "MODIS":
		return "MODIS"
	default:
		return "unknown"
	}
}

// NASA MODIS confidence: low <30, nominal 30..79, high 80..100.
func normalizeConfidence(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	switch value {
	case "l", "low":
		return "low"
	case "n", "nominal":
		return "nominal"
	case "h", "high":
		return "high"
	}
	n, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(n) || n < 0 || n > 100 {
		return "unknown"
	}
	if n < 30 {
		return "low"
	}
	if n < 80 {
		return "nominal"
	}
	return "high"
}

func validateFilters(input *FiresInput) error {
	input.Source = normalizeSource(input.Source)
	input.Confidence = strings.ToLower(input.Confidence)
	input.Intensity = strings.ToLower(input.Intensity)
	if strings.EqualFold(input.DayNight, "all") {
		input.DayNight = "all"
	} else {
		input.DayNight = strings.ToUpper(input.DayNight)
	}

	if normalizeSource(input.Source) == "unknown" {
		return fmt.Errorf("invalid source")
	}
	for _, field := range []struct {
		name, value string
		allowed     []string
	}{
		{"confidence", strings.ToLower(input.Confidence), []string{"", "all", "low", "nominal", "high"}},
		{"intensity", strings.ToLower(input.Intensity), []string{"", "all", "low", "medium", "high", "extreme"}},
		{"daynight", strings.ToUpper(input.DayNight), []string{"", "ALL", "D", "N"}},
	} {
		if !containsString(field.allowed, field.value) {
			return fmt.Errorf("invalid %s", field.name)
		}
	}
	if input.Region != "" && input.Region != "all" {
		if _, ok := ChileanRegions[input.Region]; !ok {
			return fmt.Errorf("invalid region")
		}
	}
	if input.Days < 0 || input.Days > 2 {
		return fmt.Errorf("days must be 1 or 2; only a rolling 48-hour window is retained")
	}
	if !finite(input.MinFRP) || !finite(input.MaxFRP) || input.MinFRP < 0 || input.MaxFRP < 0 || (input.MaxFRP > 0 && input.MinFRP > input.MaxFRP) {
		return fmt.Errorf("invalid FRP range")
	}
	if input.FromTS < 0 || input.ToTS < 0 || (input.ToTS > 0 && input.FromTS > input.ToTS) {
		return fmt.Errorf("invalid time range")
	}
	return nil
}

func parseFireFilters(q url.Values) (*FiresInput, error) {
	input := &FiresInput{Source: q.Get("source"), Confidence: q.Get("confidence"), Intensity: q.Get("intensity"), DayNight: q.Get("daynight"), Region: q.Get("region"), Days: 2}
	for key, dest := range map[string]*float64{"min_frp": &input.MinFRP, "max_frp": &input.MaxFRP} {
		if values, ok := q[key]; ok {
			v, err := strconv.ParseFloat(values[0], 64)
			if err != nil {
				return nil, fmt.Errorf("invalid %s", key)
			}
			*dest = v
		}
	}
	for key, dest := range map[string]*int64{"from_ts": &input.FromTS, "to_ts": &input.ToTS} {
		if values, ok := q[key]; ok {
			v, err := strconv.ParseInt(values[0], 10, 64)
			if err != nil {
				return nil, fmt.Errorf("invalid %s", key)
			}
			*dest = v
		}
	}
	if values, ok := q["days"]; ok {
		v, err := strconv.Atoi(values[0])
		if err != nil || v < 1 {
			return nil, fmt.Errorf("days must be 1 or 2")
		}
		input.Days = v
	}
	if values, ok := q["chile_only"]; ok {
		v, err := strconv.ParseBool(values[0])
		if err != nil {
			return nil, fmt.Errorf("invalid chile_only")
		}
		input.ChileOnly = v
	}
	if values, ok := q["exclude_known"]; ok {
		v, err := strconv.ParseBool(values[0])
		if err != nil {
			return nil, fmt.Errorf("invalid exclude_known")
		}
		input.ExcludeKnown = v
	}
	return input, validateFilters(input)
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }
