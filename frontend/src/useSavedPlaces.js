import { useEffect, useRef, useState } from 'react'
import { getFireAlertKey, haversineKm, isFireNearPlace, isKnownSource } from './fireUtils'

export function validatePlace(value) {
  if (!value || typeof value.name !== 'string' || !value.name.trim()) return 'Escriba un nombre para el lugar.'
  for (const [key, label, limit] of [['lat', 'latitud', 90], ['lng', 'longitud', 180]]) {
    if (!['number', 'string'].includes(typeof value[key]) || String(value[key]).trim() === '' || !Number.isFinite(Number(value[key])) || Math.abs(Number(value[key])) > limit) {
      return `La ${label} debe ser un número entre -${limit} y ${limit}.`
    }
  }
  if (!['number', 'string'].includes(typeof value.radiusKm) || !Number.isFinite(Number(value.radiusKm)) || Number(value.radiusKm) < 1 || Number(value.radiusKm) > 100) return 'El radio debe estar entre 1 y 100 km.'
  return null
}

export function sanitizePlaces(values) {
  if (!Array.isArray(values)) return []
  const ids = new Set()
  return values.filter(value => {
    if (validatePlace(value) || typeof value.id !== 'string' || !value.id || ids.has(value.id)) return false
    ids.add(value.id)
    return true
  }).map(value => ({ ...value, name: value.name.trim(), lat: Number(value.lat), lng: Number(value.lng), radiusKm: Number(value.radiusKm), notify: value.notify === true }))
}

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback }
}

export function useSavedPlaces(fires, onAlert) {
  const [places, setPlaces] = useState(() => sanitizePlaces(readJSON('matta.savedPlaces.v1', [])))
  const [storageError, setStorageError] = useState(null)
  const seen = useRef(null)
  if (seen.current === null) {
    const stored = readJSON('matta.alertSeen.v1', [])
    seen.current = new Set(Array.isArray(stored) ? stored.filter(key => typeof key === 'string').slice(-5000) : [])
  }

  useEffect(() => {
    try {
      localStorage.setItem('matta.savedPlaces.v1', JSON.stringify(places))
      setStorageError(null)
    } catch {
      setStorageError('El navegador no permite guardar los lugares. Se conservarán solo en esta sesión.')
    }
  }, [places])

  // App owns this hook: closing the editor never stops monitoring.
  useEffect(() => {
    for (const fire of fires?.features || []) {
      if (fire.properties.country !== 'Chile') continue
      // A refinery near a saved place would alert every day: known heat sources don't alert.
      if (isKnownSource(fire.properties)) continue
      for (const place of places) {
        if (!place.notify || !isFireNearPlace(place, fire)) continue
        const key = getFireAlertKey(place, fire)
        if (seen.current.has(key)) continue
        seen.current.add(key)
        const distance = haversineKm(place.lat, place.lng, fire.geometry.coordinates[1], fire.geometry.coordinates[0])
        onAlert({ alert_type: 'saved_place', message: `Detección satelital cerca de ${place.name}: ${distance.toFixed(1)} km`, feature: fire })
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification(`Alerta: ${place.name}`, { body: `Detección a ${distance.toFixed(1)} km`, tag: key, icon: '/fire-icon.png' }) } catch { /* In-app alerts remain available. */ }
        }
      }
    }
    seen.current = new Set([...seen.current].slice(-5000))
    try { localStorage.setItem('matta.alertSeen.v1', JSON.stringify([...seen.current])) } catch { /* Session deduplication remains available. */ }
  }, [fires, places, onAlert])

  return [places, setPlaces, storageError]
}
