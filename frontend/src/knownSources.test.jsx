import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { filterFires, knownSourceInfo, KNOWN_SOURCE_INFO, KNOWN_SOURCES_RESEARCH_URL } from './fireUtils'
import { useSavedPlaces } from './useSavedPlaces'
import KnownSourcePopupContent from './KnownSourcePopup'
import FilterPanel from './FilterPanel'
import App from './App'

const feed = vi.hoisted(() => ({ fires: null }))
vi.mock('./Map', () => ({ default: () => <div data-testid="map" /> }))
vi.mock('./useFireFeed', () => ({
  useFireFeed: () => ({ fires: feed.fires, loading: false, error: null, wsConnected: true })
}))

const now = Math.floor(Date.now() / 1000) - 600
const detection = (gridId, lat, lng, overrides = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lng, lat] },
  properties: { country: 'Chile', region: 'VI', region_name: "O'Higgins", satellite: 'VIIRS NOAA-20', confidence: 'n', grid_id: gridId, timestamp: now, frp: 10, severity: 'minor', ...overrides }
})
const smelter = (gridId = '-34.11_-70.46') => detection(gridId, -34.11, -70.46, {
  known_source: 'fuente_fija', known_source_name: 'Fundición Caletones', known_source_days: 4373, known_source_first_year: 2000, known_source_last_year: 2024, severity: 'major'
})
const forestFire = detection('-37.20_-72.50', -37.2, -72.5, { region: 'VIII', region_name: 'Biobío', severity: 'significant' })

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  feed.fires = null
})

describe('known heat sources', () => {
  it('has plain-language text for every kind the backend sends', () => {
    for (const kind of ['fuente_fija', 'punto_fijo', 'volcan', 'sin_vegetacion', 'mar']) {
      expect(KNOWN_SOURCE_INFO[kind].label).toBeTruthy()
      expect(KNOWN_SOURCE_INFO[kind].explanation.length).toBeGreaterThan(30)
    }
    expect(knownSourceInfo('algo_nuevo').label).toBe('Fuente de calor conocida')
  })

  it('are shown by default and hidden only when the user asks', () => {
    const features = [smelter(), forestFire]
    expect(filterFires(features, { chileOnly: true }, null)).toHaveLength(2)
    expect(filterFires(features, { chileOnly: true, showKnownSources: true }, null)).toHaveLength(2)
    expect(filterFires(features, { chileOnly: true, showKnownSources: false }, null)).toEqual([forestFire])
  })

  it('never trigger saved-place alerts, while real detections still do', () => {
    localStorage.setItem('matta.savedPlaces.v1', JSON.stringify([
      { id: 'mina', name: 'Rancagua', lat: -34.17, lng: -70.74, radiusKm: 40, notify: true },
      { id: 'casa', name: 'Los Ángeles', lat: -37.47, lng: -72.35, radiusKm: 40, notify: true }
    ]))
    const onAlert = vi.fn()
    renderHook(() => useSavedPlaces({ features: [smelter(), forestFire] }, onAlert))
    expect(onAlert).toHaveBeenCalledTimes(1)
    expect(onAlert.mock.calls[0][0].message).toContain('Los Ángeles')
  })

  it('explains in the popup what the source is, how we know, and to call 132 anyway', () => {
    render(<KnownSourcePopupContent props={smelter().properties} />)
    expect(screen.getByText('Fundición Caletones')).toBeTruthy()
    expect(screen.getByText(/no es un incendio forestal/)).toBeTruthy()
    expect(screen.getByText(/4\.373 días/)).toBeTruthy()
    expect(screen.getByText(/entre 2000 y 2024/)).toBeTruthy()
    expect(screen.getByText(/llame igual al/).textContent).toContain('132')
    expect(screen.getByRole('link', { name: /Cómo lo sabemos/ }).getAttribute('href')).toBe(KNOWN_SOURCES_RESEARCH_URL)
  })

  it('leaves out the days sentence when the cell has no history numbers', () => {
    render(<KnownSourcePopupContent props={{ ...smelter().properties, known_source: 'volcan', known_source_name: '', known_source_days: 0 }} />)
    expect(screen.getByText('Volcán')).toBeTruthy()
    expect(screen.queryByText(/días entre/)).toBeNull()
  })

  it('can be hidden from the filter panel, which then shows as active', () => {
    const setFilters = vi.fn()
    const filters = { source: 'all', confidence: 'all', intensity: 'all', daynight: 'all', region: 'all', minFrp: 0, maxFrp: 0, chileOnly: true, showKnownSources: true }
    const view = render(<FilterPanel filters={filters} setFilters={setFilters} regions={{}} isMobile={false} isOpen />)
    expect(screen.queryByText('Activos')).toBeNull()
    fireEvent.click(screen.getByLabelText('Mostrar fuentes de calor conocidas'))
    expect(setFilters.mock.calls[0][0](filters).showKnownSources).toBe(false)
    view.rerender(<FilterPanel filters={{ ...filters, showKnownSources: false }} setFilters={setFilters} regions={{}} isMobile={false} isOpen />)
    expect(screen.getByText('Activos')).toBeTruthy()
  })

  it('are counted apart from fires and explained from the legend', async () => {
    window.innerWidth = 1280
    feed.fires = { type: 'FeatureCollection', features: [smelter('-34.11_-70.46'), smelter('-34.10_-70.46'), forestFire], metadata: { fetched_at: new Date().toISOString() } }
    render(<App />)
    await screen.findByTestId('map')

    // On-demand breakdown: all detections, with the known ones called out
    fireEvent.click(screen.getByText('Desglose del mapa'))
    expect(screen.getByText(/3 detecciones \(2 en fuentes conocidas\)/)).toBeTruthy()
    // Side panel: only the forest fire counts, even though the smelter is "major"
    expect(within(screen.getByRole('group', { name: 'Grupos de detecciones' })).getByText('1')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Con actividad alta o muy alta' })).getByText('1')).toBeTruthy()
    // Legend: grey diamond entry with the live count
    const legend = screen.getByText(/Fuente de calor conocida/).closest('.map-legend')
    expect(within(legend).getByText(/2 detecciones/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '¿Por qué hay puntos en gris?' }))
    expect(screen.getByRole('button', { name: /Información y emergencias/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('heading', { name: '¿Todos los puntos del mapa son incendios?' })).toBeTruthy()
    expect(screen.getByText(/1 de cada 4/)).toBeTruthy()
  })
})
