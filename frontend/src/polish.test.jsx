import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import App from './App'
import FWIPanel, { DANGER_CLASSES } from './FWIPanel'
import SavedPlacesPanel from './SavedPlacesPanel'
import { countActiveFilters, DEFAULT_FILTERS, exportUrl } from './fireUtils'

const feed = vi.hoisted(() => ({ fires: null }))
vi.mock('./Map', () => ({ default: ({ viewRequest }) => <div data-testid="map">{JSON.stringify(viewRequest)}</div> }))
vi.mock('./useFireFeed', () => ({
  useFireFeed: () => ({ fires: feed.fires, loading: false, error: null, wsConnected: true })
}))

const detection = (overrides = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-72.5, -37.2] },
  properties: { country: 'Chile', region: 'VIII', region_name: 'Biobío', satellite: 'VIIRS NOAA-20', confidence: 'n', grid_id: 'g1', timestamp: Math.floor(Date.now() / 1000) - 600, frp: 10, severity: 'significant', ...overrides }
})

async function renderApp(width) {
  window.innerWidth = width
  await act(async () => { render(<App />) })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  feed.fires = null
})

describe('map tools', () => {
  it('open one at a time, and Escape closes the open one back on its button', async () => {
    await renderApp(1280)
    fireEvent.click(screen.getByRole('button', { name: 'Filtros' }))
    expect(screen.getByRole('region', { name: /Filtros/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Lugares' }))
    expect(screen.queryByRole('region', { name: /Filtros/ })).toBeNull()
    expect(screen.getByRole('region', { name: 'Lugares guardados' })).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Lugares guardados' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lugares' }))
  })

  it('show how many filters are active on the toolbar', async () => {
    localStorage.setItem('matta.filters.v1', JSON.stringify({ region: 'VIII', daynight: 'N' }))
    await renderApp(1280)
    expect(screen.getByRole('button', { name: 'Filtros (2 activos)' })).toBeTruthy()
  })
})

describe('downloads', () => {
  it('carry the filters and the time window of the map', () => {
    const url = exportUrl('csv', { ...DEFAULT_FILTERS, region: 'VIII', showKnownSources: false, minFrp: 10 }, { min: 100, max: 200 })
    const params = new URL(url, 'http://localhost').searchParams
    expect(params.get('format')).toBe('csv')
    expect(params.get('chile_only')).toBe('true')
    expect(params.get('exclude_known')).toBe('true')
    expect(params.get('region')).toBe('VIII')
    expect(params.get('min_frp')).toBe('10')
    expect(params.get('from_ts')).toBe('100')
    expect(params.get('to_ts')).toBe('200')
    expect(params.has('source')).toBe(false)
  })

  it('are real download links in the menu', async () => {
    localStorage.setItem('matta.filters.v1', JSON.stringify({ region: 'VIII' }))
    await renderApp(1280)
    fireEvent.click(screen.getByRole('button', { name: /Descargar/ }))
    const csv = screen.getByRole('link', { name: /CSV/ })
    expect(csv.getAttribute('href')).toContain('region=VIII')
    expect(csv.hasAttribute('download')).toBe(true)
  })

  it('count only the filters that differ from the defaults', () => {
    expect(countActiveFilters(DEFAULT_FILTERS)).toBe(0)
    expect(countActiveFilters({ ...DEFAULT_FILTERS, chileOnly: false, maxFrp: 50 })).toBe(2)
  })
})

describe('map states', () => {
  it('shows the latest filtered group per region and focuses its coordinates', async () => {
    const now = Math.floor(Date.now() / 1000)
    feed.fires = { features: [
      detection({ grid_id: 'a', timestamp: now - 7200 }),
      detection({ grid_id: 'b', timestamp: now - 900, region: 'VII', region_name: 'Maule' }),
      detection({ grid_id: 'c', timestamp: now - 600, severity: 'minor', detection_count: 7 }),
      detection({ grid_id: 'd', timestamp: now - 60, known_source: 'volcan', region_name: 'Ñuble' }),
      detection({ grid_id: 'e', timestamp: now - 30, country: 'Argentina' })
    ] }
    await renderApp(390)
    const panel = within(screen.getByRole('region', { name: 'Actividad satelital' }))
    const rows = panel.getAllByRole('button', { name: /Ver en el mapa/ })
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('Biobío')
    expect(rows[0].textContent).toContain('Actividad baja')
    expect(rows[0].querySelector('.recent-ring')).toBeTruthy()
    expect(rows[1].textContent).toContain('Maule')
    fireEvent.click(rows[0])
    expect(JSON.parse(screen.getByTestId('map').textContent)).toMatchObject({ kind: 'area', lat: -37.2, lng: -72.5 })
    fireEvent.click(screen.getByRole('button', { name: 'Filtros' }))
    fireEvent.change(screen.getByRole('combobox', { name: /Satélite/ }), { target: { value: 'MODIS' } })
    expect(panel.queryByText('Biobío')).toBeNull()
    expect(panel.getByText(/Sin observaciones/)).toBeTruthy()
  })

  it('keeps the time window available on phones and returns to now when closing playback', async () => {
    const now = Math.floor(Date.now() / 1000)
    feed.fires = { features: [detection({ timestamp: now - 7200 }), detection({ timestamp: now - 1200 })] }
    await renderApp(390)
    expect(screen.queryByRole('slider')).toBeNull()
    const windowSize = screen.getByRole('combobox', { name: 'Mostrar' })
    fireEvent.change(windowSize, { target: { value: '1h' } })
    fireEvent.click(screen.getByRole('button', { name: 'Evolución' }))
    fireEvent.change(screen.getByRole('slider'), { target: { value: 0 } })
    expect(screen.getByText('Última observación hace 2 h')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Volver a ahora' }))
    expect(screen.queryByRole('slider')).toBeNull()
    expect(windowSize.value).toBe('1h')
    expect(screen.getByText('Última observación hace 20 min')).toBeTruthy()
  })

  it('uses the latest visible observation without changing the fetch time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-14T20:00:00Z'))
    const now = Date.now() / 1000
    feed.fires = {
      features: [
        detection({ timestamp: now - 14 * 3600, satellite: 'VIIRS NOAA-21' }),
        detection({ timestamp: now - 3 * 3600, country: 'Argentina', grid_id: 'g2' })
      ],
      metadata: { fetched_at: new Date().toISOString() }
    }
    await renderApp(1280)
    expect(screen.getByText('Última observación hace 14 h')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Filtros' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Solo Chile' }))
    expect(screen.getByText('Última observación hace 3 h')).toBeTruthy()
    const source = screen.getByRole('combobox', { name: /Satélite/ })
    fireEvent.change(source, { target: { value: 'NOAA-21' } })
    expect(screen.getByText('Última observación hace 14 h')).toBeTruthy()
    fireEvent.change(source, { target: { value: 'MODIS' } })
    expect(screen.getByText('Última observación sin datos')).toBeTruthy()
    expect(screen.getByText(/Consulta .*\(ahora\)/)).toBeTruthy()
  })

  it('clears only the retired satellite from saved filters', async () => {
    localStorage.setItem('matta.filters.v1', JSON.stringify({ source: 'Suomi', region: 'VIII' }))
    await renderApp(1280)
    expect(JSON.parse(localStorage.getItem('matta.filters.v1'))).toMatchObject({ source: 'all', region: 'VIII' })
  })

  it('say when the filters hide every detection, and clear them', async () => {
    feed.fires = { type: 'FeatureCollection', features: [detection()], metadata: { fetched_at: new Date().toISOString() } }
    localStorage.setItem('matta.filters.v1', JSON.stringify({ region: 'XII' }))
    await renderApp(1280)
    expect(screen.getByText('Ninguna detección coincide con los filtros.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.queryByText('Ninguna detección coincide con los filtros.')).toBeNull()
  })

  it('start the legend collapsed on a phone and open it on demand', async () => {
    await renderApp(390)
    const toggle = screen.getByRole('button', { name: /Leyenda/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Muy alta')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('Muy alta')).toBeTruthy()
  })
})

describe('peak hours notice', () => {
  // 13:00 in Santiago (UTC-3 in December): inside the 12:00-18:00 window
  const peakTime = new Date('2026-12-01T16:00:00Z')

  it('can be hidden for the rest of the visit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(peakTime)
    await renderApp(1280)
    expect(screen.getByText('Horario de mayor riesgo (12:00–18:00).')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar este aviso' }))
    expect(screen.queryByText('Horario de mayor riesgo (12:00–18:00).')).toBeNull()

    cleanup()
    await renderApp(1280)
    expect(screen.queryByText('Horario de mayor riesgo (12:00–18:00).')).toBeNull()
  })

  it('keeps the explanation one tap away on a phone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(peakTime)
    await renderApp(390)
    expect(screen.queryByText(/El 70% de los incendios/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ver más' }))
    expect(screen.getByText(/El 70% de los incendios/)).toBeTruthy()
  })
})

describe('saved places', () => {
  it('open a place on the map from the list', () => {
    const place = { id: 'home', name: 'Home', lat: -33.45, lng: -70.65, radiusKm: 10, notify: true }
    const onFocusPlace = vi.fn()
    render(<SavedPlacesPanel places={[place]} setPlaces={vi.fn()} onFocusPlace={onFocusPlace} />)
    fireEvent.click(screen.getByRole('button', { name: /^Home/ }))
    expect(onFocusPlace).toHaveBeenCalledWith(place)
  })
})

describe('fire weather panel', () => {
  it('gives every danger class its own colour', () => {
    expect(new Set(DANGER_CLASSES.map(c => c.color)).size).toBe(DANGER_CLASSES.length)
  })

  it('lists the cities north to south and picks one from the list', async () => {
    const city = (fwi, danger_class, latitude) => ({ fwi, danger_class, latitude, ffmc: 85, dmc: 20, dc: 100, isi: 5, history_days: 90 })
    const data = {
      Santiago: city(17, 'Alto', -33.45),
      Arica: city(26, 'Muy Alto', -18.48),
      Valparaiso: city(9, 'Moderado', -33.05)
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }))
    render(<FWIPanel isMobile={false} collapsed={false} />)
    const list = await screen.findByRole('list')
    const rows = within(list).getAllByRole('button')
    expect(rows.map(row => row.querySelector('.fwi-city-name').textContent)).toEqual(['Arica', 'Valparaíso', 'Santiago'])

    fireEvent.click(within(list).getByRole('button', { name: /Arica/ }))
    expect(screen.getByRole('combobox').value).toBe('Arica')
  })
})
