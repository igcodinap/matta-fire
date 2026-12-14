import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import App from './App'

// Keep the real App and accordion panels, isolate network/map boundaries.
vi.mock('./Map', () => ({ default: () => <div data-testid="map" /> }))
vi.mock('./useFireFeed', () => ({
  useFireFeed: () => ({ fires: null, loading: false, error: null, wsConnected: false })
}))

const labels = {
  activity: /Últimas observaciones/,
  risk: /Peligro meteorológico/,
  info: /Información y emergencias/,
  burns: /Quemas agrícolas/
}
const header = panel => screen.getByRole('button', { name: labels[panel] })
function expectExpanded(active) {
  for (const panel of Object.keys(labels)) {
    expect(header(panel).getAttribute('aria-expanded')).toBe(String(panel === active))
  }
}
function resize(width) {
  act(() => {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each(Object.keys(labels))('desktop can close %s and keep every panel closed', async panel => {
  window.innerWidth = 1280
  let view
  await act(async () => { view = render(<App />) })
  expectExpanded('activity')
  if (panel !== 'activity') fireEvent.click(header(panel))
  expectExpanded(panel)
  fireEvent.click(header(panel))
  expectExpanded(null)
  view.rerender(<App />)
  expectExpanded(null)
})

it('mobile shows activity first and preserves manual selection or collapse across viewport changes', async () => {
  window.innerWidth = 390
  await act(async () => { render(<App />) })
  expectExpanded('activity')
  fireEvent.click(header('info'))
  expectExpanded('info')
  fireEvent.click(header('risk'))
  expectExpanded('risk')
  fireEvent.click(header('risk'))
  expectExpanded(null)
  resize(1280)
  expectExpanded(null)
  fireEvent.click(header('burns'))
  expectExpanded('burns')
  resize(390)
  expectExpanded('burns')
  fireEvent.click(header('burns'))
  expectExpanded(null)
  resize(1280)
  expectExpanded(null)
})
