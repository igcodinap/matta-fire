// Haversine formula to calculate distance between two coordinates in kilometers
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371 // Earth's radius in km
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

function toRad(deg) {
  return deg * (Math.PI / 180)
}

// Filter fires by multiple criteria
export function filterFires(features, filters, timeRange, metadata) {
  if (!features) return []

  return features.filter(f => {
    const p = f.properties

    // Chile-only filter (default enabled)
    if (filters.chileOnly && p.country !== 'Chile') {
      return false
    }

    // Source filter
    if (filters.source && filters.source !== 'all') {
      if (normalizeSource(p.satellite) !== normalizeSource(filters.source)) return false
    }

    if (filters.confidence && filters.confidence !== 'all' && normalizeConfidence(p.confidence) !== filters.confidence.toLowerCase()) return false

    // Intensity filter (based on FRP)
    if (filters.intensity && filters.intensity !== 'all') {
      const frp = p.frp || 0
      switch (filters.intensity) {
        case 'extreme':
          if (frp < 100) return false
          break
        case 'high':
          if (frp < 50 || frp >= 100) return false
          break
        case 'medium':
          if (frp < 20 || frp >= 50) return false
          break
        case 'low':
          if (frp >= 20) return false
          break
        default:
          break
      }
    }

    // Day/Night filter
    if (filters.daynight && filters.daynight !== 'all') {
      if (p.daynight?.toUpperCase() !== filters.daynight.toUpperCase()) return false
    }

    // Region filter
    if (filters.region && filters.region !== 'all') {
      if (p.region !== filters.region) return false
    }

    // FRP range filter
    if (filters.minFrp > 0 && (p.frp || 0) < filters.minFrp) return false
    if (filters.maxFrp > 0 && (p.frp || 0) > filters.maxFrp) return false

    // Time range filter
    if (timeRange?.min > 0 && p.timestamp < timeRange.min) return false
    if (timeRange?.max < Infinity && p.timestamp > timeRange.max) return false

    return true
  })
}

// Generate unique key for a fire alert
// Uses place ID + grid ID + fire timestamp for uniqueness across days
export function getFireAlertKey(place, fire) {
  const props = fire.properties
  const gridId = props.grid_id || `${fire.geometry.coordinates[1]}-${fire.geometry.coordinates[0]}`
  // Use timestamp or acq_date+acq_time combo for uniqueness across days
  const fireKey = props.timestamp
    ? `${gridId}:${props.timestamp}`
    : `${gridId}:${props.acq_date}:${props.acq_time}`
  return `${place.id}:${fireKey}`
}

// Check if a fire is within a place's radius
export function isFireNearPlace(place, fire) {
  const [lon, lat] = fire.geometry.coordinates
  const distance = haversineKm(place.lat, place.lng, lat, lon)
  return distance <= place.radiusKm
}

export function normalizeSource(value = '') {
  const key = value.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/NRT$/, '')
  if (['VIIRSNOAA20', 'NOAA20'].includes(key)) return 'VIIRS_NOAA20'
  if (['VIIRSSNPP', 'VIIRSSUOMINPP', 'SNPP', 'SUOMINPP', 'SUOMI'].includes(key)) return 'VIIRS_SNPP'
  return key
}

export function normalizeConfidence(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (['l', 'low'].includes(text)) return 'low'
  if (['n', 'nominal'].includes(text)) return 'nominal'
  if (['h', 'high'].includes(text)) return 'high'
  if (text !== '' && Number.isFinite(Number(text)) && Number(text) >= 0 && Number(text) <= 100) return Number(text) < 30 ? 'low' : Number(text) < 80 ? 'nominal' : 'high'
  return 'unknown'
}

export function groupFires(features = []) {
  const groups = new Map()
  for (const feature of features) {
    const coordinates = feature.geometry?.coordinates
    if (!coordinates || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1]) || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90) continue
    const key = feature.properties.grid_id || `${coordinates}:${feature.properties.timestamp}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(feature)
  }
  return [...groups.values()].map(group => {
    group.sort((a, b) => b.properties.timestamp - a.properties.timestamp)
    return { main: group[0], trail: group.slice(1, 6) }
  })
}

export function observationRange(bounds, percent, windowSize, nowSeconds) {
  const end = Math.floor(percent === 100 ? nowSeconds : bounds.min + (bounds.max - bounds.min) * percent / 100)
  const hours = Number.parseInt(windowSize, 10)
  return { min: windowSize === 'all' ? 0 : end - hours * 3600, max: end }
}

export function validateFRPRange(filters) {
  if (!Number.isFinite(filters.minFrp) || !Number.isFinite(filters.maxFrp) || filters.minFrp < 0 || filters.maxFrp < 0) return 'La potencia FRP debe ser un número mayor o igual a cero.'
  if (filters.maxFrp > 0 && filters.minFrp > filters.maxFrp) return 'El FRP mínimo no puede superar al máximo.'
  return null
}
