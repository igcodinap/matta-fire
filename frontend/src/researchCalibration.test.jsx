import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import FWIPanel, { getClassHistory } from './FWIPanel'
import { isPeakFireHours } from './fireUtils'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('numbers from the CONAF research', () => {
  it('marks 12:00-17:59 Chile time as the peak hours (70% of big fires started then)', () => {
    // December: Chile is UTC-3
    expect(isPeakFireHours(new Date('2026-12-01T14:59:00Z'))).toBe(false) // 11:59
    expect(isPeakFireHours(new Date('2026-12-01T15:00:00Z'))).toBe(true) // 12:00
    expect(isPeakFireHours(new Date('2026-12-01T20:59:00Z'))).toBe(true) // 17:59
    expect(isPeakFireHours(new Date('2026-12-01T21:00:00Z'))).toBe(false) // 18:00
  })

  it('explains what each FWI class has meant, for every class the backend sends', () => {
    const lines = ['Bajo', 'Moderado', 'Alto', 'Muy Alto', 'Extremo'].map(getClassHistory)
    expect(new Set(lines).size).toBe(5)
    expect(getClassHistory('Muy Alto')).toContain('64%')
    expect(getClassHistory('Extremo')).toContain('20 veces')
  })

  it('shows the class history with its caveats in the panel', async () => {
    const data = { Santiago: { fwi: 25, ffmc: 90, dmc: 40, dc: 300, isi: 8, danger_class: 'Muy Alto', danger_color: '#ef4444', history_days: 90 } }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }))
    render(<FWIPanel isMobile={false} collapsed={false} />)
    expect(await screen.findByText(/Casi dos de cada tres incendios/)).toBeTruthy()
    expect(screen.getByText(/Son asociaciones, no causas/)).toBeTruthy()
    expect(screen.queryByText(/sin calibración local/)).toBeNull()
  })
})
