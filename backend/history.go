package main

import (
	"fmt"
	"math"
	"sync"
	"time"
)

// =============================================================================
// Fire History System - 48h in-memory storage with 0.01-degree grid deduplication
// =============================================================================

const (
	GridSize        = 0.01 // 0.01 degrees; longitude width varies with latitude
	MaxFireAge      = 48 * time.Hour
	CleanupInterval = 1 * time.Hour
)

// FireRecord represents a unique fire location with tracking data
type FireRecord struct {
	GridID         string    `json:"grid_id"`
	Latitude       float64   `json:"latitude"`  // Average lat of detections
	Longitude      float64   `json:"longitude"` // Average lon of detections
	FirstSeen      time.Time `json:"first_seen"`
	LastSeen       time.Time `json:"last_seen"`
	DetectionCount int       `json:"detection_count"`
	MaxFRP         float64   `json:"max_frp"`     // Peak intensity
	CurrentFRP     float64   `json:"current_frp"` // Latest FRP
	Region         string    `json:"region"`
	Satellites     []string  `json:"satellites"` // Which satellites detected it
	WindSpeed      float64   `json:"wind_speed"`
	WindDirection  float64   `json:"wind_direction"`
	Severity       string    `json:"severity"` // minor, moderate, significant, major
	// Kind of known non-fire heat source in this cell, if any (known_sources.go).
	// Such groups are kept out of the major-fire list and the severity counts.
	KnownSource  string `json:"known_source,omitempty"`
	observedKeys map[string]struct{}
}

// FireHistory manages the 48h fire history with deduplication
type FireHistory struct {
	mu    sync.RWMutex
	fires map[string]*FireRecord // key: grid_id
}

var fireHistory = &FireHistory{
	fires: make(map[string]*FireRecord),
}

// GetGridID returns the grid cell ID for given coordinates
func GetGridID(lat, lon float64) string {
	gridLat := math.Round(lat/GridSize) * GridSize
	gridLon := math.Round(lon/GridSize) * GridSize
	return fmt.Sprintf("%.2f_%.2f", gridLat, gridLon)
}

func GetObservationID(gridID, satellite, acqDate, acqTime string) string {
	return fmt.Sprintf("%s|%s|%s|%s", gridID, satellite, acqDate, acqTime)
}

// AddDetection adds or updates a fire detection
func (h *FireHistory) AddDetection(lat, lon, frp float64, region, satellite, acqDate, acqTime string, observedAt time.Time, windSpeed, windDir float64) *FireRecord {
	h.mu.Lock()
	defer h.mu.Unlock()

	gridID := GetGridID(lat, lon)
	if observedAt.IsZero() {
		observedAt = time.Now().UTC()
	}
	observedAt = observedAt.UTC()
	observedKey := fmt.Sprintf("%.5f|%.5f|%s", lat, lon, GetObservationID(gridID, satellite, acqDate, acqTime))

	if existing, ok := h.fires[gridID]; ok {
		if existing.observedKeys == nil {
			existing.observedKeys = make(map[string]struct{})
		}
		if _, seen := existing.observedKeys[observedKey]; seen {
			return copyFireRecord(existing)
		}
		existing.observedKeys[observedKey] = struct{}{}

		existing.DetectionCount++
		if frp > existing.MaxFRP {
			existing.MaxFRP = frp
		}
		// Update average position
		n := float64(existing.DetectionCount)
		existing.Latitude = (existing.Latitude*(n-1) + lat) / n
		existing.Longitude = (existing.Longitude*(n-1) + lon) / n
		if observedAt.Before(existing.FirstSeen) {
			existing.FirstSeen = observedAt
		}
		if observedAt.After(existing.LastSeen) || observedAt.Equal(existing.LastSeen) {
			existing.LastSeen = observedAt
			existing.CurrentFRP = frp
			existing.WindSpeed = windSpeed
			existing.WindDirection = windDir
		}
		// Track satellites
		if !containsString(existing.Satellites, satellite) {
			existing.Satellites = append(existing.Satellites, satellite)
		}
		existing.Severity = calculateSeverity(existing.DetectionCount, existing.MaxFRP, existing.DurationHours())
		return copyFireRecord(existing)
	}

	// New fire
	fire := &FireRecord{
		GridID:         gridID,
		Latitude:       lat,
		Longitude:      lon,
		FirstSeen:      observedAt,
		LastSeen:       observedAt,
		DetectionCount: 1,
		MaxFRP:         frp,
		CurrentFRP:     frp,
		Region:         region,
		Satellites:     []string{satellite},
		WindSpeed:      windSpeed,
		WindDirection:  windDir,
		Severity:       calculateSeverity(1, frp, 0),
		KnownSource:    knownSources[gridID].Kind,
		observedKeys:   map[string]struct{}{observedKey: {}},
	}
	h.fires[gridID] = fire
	return copyFireRecord(fire)
}

// DurationHours returns the elapsed time between first and last retained observations
func (f *FireRecord) DurationHours() float64 {
	return f.LastSeen.Sub(f.FirstSeen).Hours()
}

// DurationString returns human-readable duration
func (f *FireRecord) DurationString() string {
	dur := f.LastSeen.Sub(f.FirstSeen)
	if dur < time.Minute {
		return "reciente"
	}
	if dur < time.Hour {
		return fmt.Sprintf("%d min", int(dur.Minutes()))
	}
	return fmt.Sprintf("%.1f horas", dur.Hours())
}

// calculateSeverity determines fire severity based on multiple factors
func calculateSeverity(detections int, maxFRP, hours float64) string {
	// Score based on detections (confirmed by multiple passes)
	score := 0
	if detections >= 10 {
		score += 3
	} else if detections >= 5 {
		score += 2
	} else if detections >= 3 {
		score += 1
	}

	// Score based on intensity
	if maxFRP >= 100 {
		score += 3
	} else if maxFRP >= 50 {
		score += 2
	} else if maxFRP >= 20 {
		score += 1
	}

	// Score based on duration
	if hours >= 6 {
		score += 2
	} else if hours >= 2 {
		score += 1
	}

	// Determine severity
	switch {
	case score >= 6:
		return "major" // 🔴 Major fire - high priority
	case score >= 4:
		return "significant" // 🟠 Significant - needs attention
	case score >= 2:
		return "moderate" // 🟡 Moderate - monitor
	default:
		return "minor" // 🟢 Minor - new or small
	}
}

// Cleanup removes fires older than 24 hours
func (h *FireHistory) Cleanup() int {
	h.mu.Lock()
	defer h.mu.Unlock()

	cutoff := time.Now().Add(-MaxFireAge)
	removed := 0

	for id, fire := range h.fires {
		if fire.LastSeen.Before(cutoff) {
			delete(h.fires, id)
			removed++
		}
	}

	return removed
}

// copyFireRecord creates a deep copy of a FireRecord
func copyFireRecord(f *FireRecord) *FireRecord {
	copy := *f
	copy.Satellites = append([]string{}, f.Satellites...)
	copy.observedKeys = nil
	return &copy
}

// GetAll returns all current fires (deep copied to prevent race conditions)
func (h *FireHistory) GetAll() []*FireRecord {
	h.mu.RLock()
	defer h.mu.RUnlock()

	fires := make([]*FireRecord, 0, len(h.fires))
	for _, fire := range h.fires {
		fires = append(fires, copyFireRecord(fire))
	}
	return fires
}

// GetStats returns summary statistics
func (h *FireHistory) GetStats() map[string]interface{} {
	h.mu.RLock()
	defer h.mu.RUnlock()

	stats := map[string]int{
		"minor": 0, "moderate": 0, "significant": 0, "major": 0,
	}

	var totalDetections, knownGroups int
	var oldestFire *FireRecord

	for _, fire := range h.fires {
		if fire.KnownSource != "" {
			knownGroups++ // industry, volcanoes, desert, sea: not ranked as fire activity
		} else {
			stats[fire.Severity]++
		}
		totalDetections += fire.DetectionCount
		if oldestFire == nil || fire.FirstSeen.Before(oldestFire.FirstSeen) {
			oldestFire = fire
		}
	}

	result := map[string]interface{}{
		"total_unique_fires":  len(h.fires), // Legacy field; values count grid groups, not incidents.
		"total_grid_groups":   len(h.fires),
		"retention_hours":     48,
		"total_detections":    totalDetections,
		"by_severity":         stats,
		"known_source_groups": knownGroups,
	}

	if oldestFire != nil {
		result["oldest_fire_hours"] = oldestFire.DurationHours()
	}

	return result
}

// GetMajorFires returns fires with significant or major severity (deep copied)
func (h *FireHistory) GetMajorFires() []*FireRecord {
	h.mu.RLock()
	defer h.mu.RUnlock()

	var major []*FireRecord
	for _, fire := range h.fires {
		if fire.KnownSource == "" && (fire.Severity == "major" || fire.Severity == "significant") {
			major = append(major, copyFireRecord(fire))
		}
	}
	return major
}

func containsString(slice []string, s string) bool {
	for _, item := range slice {
		if item == s {
			return true
		}
	}
	return false
}

// Rebuild from the retained observation snapshot so expired pixels cannot inflate
// counts or peak FRP indefinitely inside an otherwise recently observed group.
func (h *FireHistory) Replace(features []Feature) {
	next := &FireHistory{fires: make(map[string]*FireRecord)}
	for _, feature := range features {
		p := feature.Properties
		next.AddDetection(p.Latitude, p.Longitude, p.FRP, p.Region, p.Satellite, p.AcqDate, p.AcqTime, p.ObservedAt, p.WindSpeed, p.WindDirection)
	}
	h.mu.Lock()
	h.fires = next.fires
	h.mu.Unlock()
}

func applyHistory(feature *Feature, h *FireHistory) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	p := &feature.Properties
	record := h.fires[GetGridID(p.Latitude, p.Longitude)]
	if record == nil {
		return
	}
	p.GridID = record.GridID
	p.DetectionCount = record.DetectionCount
	p.MaxFRP = record.MaxFRP
	p.Severity = record.Severity
	p.FirstSeen = record.FirstSeen.In(chileTZ).Format("02-01 15:04")
	p.Duration = record.DurationString()
}

func retainedObservations(features []Feature, now time.Time) []Feature {
	result := []Feature{}
	seen := make(map[string]bool)
	cutoff := now.Add(-MaxFireAge).Unix()
	for _, feature := range features {
		p := feature.Properties
		if p.Timestamp < cutoff || p.Timestamp > now.Unix() {
			continue
		}
		key := fmt.Sprintf("%.5f|%.5f|%s|%d", p.Latitude, p.Longitude, p.Satellite, p.Timestamp)
		if seen[key] {
			continue
		}
		seen[key] = true
		result = append(result, feature)
	}
	return result
}

func latestObservation(features []Feature) *time.Time {
	var latest int64
	for _, feature := range features {
		if feature.Properties.Timestamp > latest {
			latest = feature.Properties.Timestamp
		}
	}
	if latest == 0 {
		return nil
	}
	value := time.Unix(latest, 0).UTC()
	return &value
}
