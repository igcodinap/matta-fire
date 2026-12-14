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

// Known heat sources: places where satellites see heat that is not a forest fire.
// The backend tags them from the research notebook's labels of 24 years of NASA
// data (see /research/eda-inicial/#satelites). They stay on the map in grey.
export const KNOWN_SOURCES_RESEARCH_URL = '/research/eda-inicial/#satelites'

export const KNOWN_SOURCE_INFO = {
  fuente_fija: {
    icon: '🏭',
    label: 'Fuente industrial conocida',
    explanation: 'La NASA registra este lugar como una fuente fija de calor: una instalación industrial, como una fundición, una planta o una refinería.'
  },
  punto_fijo: {
    icon: '📍',
    label: 'Punto de calor repetido',
    explanation: 'Los satélites vieron calor aquí en 50 días o más desde el año 2000. Un incendio forestal no arde tantos días en el mismo lugar: puede ser una instalación industrial.'
  },
  volcan: {
    icon: '🌋',
    label: 'Volcán',
    explanation: 'Es un volcán activo: el calor del cráter o de la lava se ve desde el espacio.'
  },
  sin_vegetacion: {
    icon: '🏜️',
    label: 'Zona sin vegetación',
    explanation: 'Aquí casi no hay pasto ni árboles que puedan quemarse. El calor probablemente viene de faenas mineras o industriales del desierto.'
  },
  mar: {
    icon: '🚢',
    label: 'Punto en el mar',
    explanation: 'Está en el mar: puede ser un barco o una instalación en la costa.'
  }
}

const UNKNOWN_KIND_INFO = {
  icon: '🏭',
  label: 'Fuente de calor conocida',
  explanation: 'Los satélites ven calor en este lugar de forma habitual, y no por incendios forestales.'
}

export function knownSourceInfo(kind) {
  return KNOWN_SOURCE_INFO[kind] || UNKNOWN_KIND_INFO
}

export function isKnownSource(properties) {
  return Boolean(properties?.known_source)
}

// Activity classes of a grid group. One list for the map markers, clusters and legend.
export const SEVERITY_LEVELS = [
  { key: 'major', label: 'Muy alta', color: '#dc2626' },
  { key: 'significant', label: 'Alta', color: '#f97316' },
  { key: 'moderate', label: 'Moderada', color: '#eab308' },
  { key: 'minor', label: 'Baja', color: '#22c55e' }
]

export function severityLevel(severity) {
  return SEVERITY_LEVELS.find(level => level.key === severity) || SEVERITY_LEVELS[3]
}

export function severityColor(severity) {
  return severityLevel(severity).color
}

// Recency describes the observation time, independently of activity or discovery.
export const RECENT_HOURS = 3

export function isRecentObservation(timestamp, now) {
  const age = now - timestamp * 1000
  return Number.isFinite(timestamp) && timestamp > 0 && age >= 0 && age <= RECENT_HOURS * 3600000
}

// Chile only, every satellite and class, and known heat sources shown in grey.
export const DEFAULT_FILTERS = Object.freeze({
  source: 'all',
  confidence: 'all',
  intensity: 'all',
  daynight: 'all',
  region: 'all',
  minFrp: 0,
  maxFrp: 0,
  chileOnly: true,
  showKnownSources: true
})

// How many filters differ from the defaults (toolbar badge and the "Activos" tag)
export function countActiveFilters(filters = {}) {
  return Object.entries(DEFAULT_FILTERS).filter(([key, fallback]) => {
    const value = filters[key] ?? fallback
    if (key === 'minFrp' || key === 'maxFrp') return value > 0
    return value !== fallback
  }).length
}

// Download link for the detections on screen: same filters and time window as the map
export function exportUrl(format, filters, timeRange = {}) {
  const params = new URLSearchParams({ format, days: '2' })
  if (filters.chileOnly) params.set('chile_only', 'true')
  if (filters.showKnownSources === false) params.set('exclude_known', 'true')
  if (filters.source !== 'all') params.set('source', filters.source)
  if (filters.confidence !== 'all') params.set('confidence', filters.confidence)
  if (filters.intensity !== 'all') params.set('intensity', filters.intensity)
  if (filters.daynight !== 'all') params.set('daynight', filters.daynight)
  if (filters.region !== 'all') params.set('region', filters.region)
  if (filters.minFrp > 0) params.set('min_frp', filters.minFrp.toString())
  if (filters.maxFrp > 0) params.set('max_frp', filters.maxFrp.toString())
  if (timeRange.min > 0) params.set('from_ts', timeRange.min.toString())
  if (timeRange.max < Infinity) params.set('to_ts', timeRange.max.toString())
  return `/api/export?${params.toString()}`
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

    // Known heat sources are shown (in grey) unless the user hides them
    if (filters.showKnownSources === false && isKnownSource(p)) {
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
  if (['VIIRSNOAA21', 'NOAA21'].includes(key)) return 'VIIRS_NOAA21'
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

// Human-readable age of a unix timestamp (seconds)
export function formatAge(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null
  const seconds = Math.floor(now / 1000 - timestamp)
  if (seconds < 0) return null
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `hace ${hours} h`
  const days = Math.floor(hours / 24)
  return `hace ${days} d`
}

const detectionTime = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
})

export function formatDetectionTime(timestamp) {
  const date = new Date(timestamp * 1000)
  return timestamp && Number.isFinite(date.getTime()) ? detectionTime.format(date) : 'Desconocido'
}

// Check if current time is in peak fire hours (Chilean time). 70% of CONAF fires
// of 200 ha or more (1985-2024) started between 12:00 and 17:59.
export function isPeakFireHours(now = new Date()) {
  // Get Chilean time (America/Santiago)
  const chileanTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Santiago' }))
  const hour = chileanTime.getHours()
  return hour >= 12 && hour < 18 // 12:00 - 17:59
}
