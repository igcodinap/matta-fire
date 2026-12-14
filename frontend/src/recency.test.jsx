import { expect, it } from 'vitest'
import { clusterIcon } from './Map'
import { isRecentObservation, severityColor } from './fireUtils'

it('expires at the three-hour boundary and ignores invalid and future timestamps', () => {
  const now = Date.UTC(2026, 11, 14, 21)
  const cutoff = now / 1000 - 3 * 3600
  expect(isRecentObservation(cutoff, now)).toBe(true)
  expect(isRecentObservation(cutoff, now + 1000)).toBe(false)
  for (const timestamp of [null, 0, NaN, undefined, now / 1000 + 1]) {
    expect(isRecentObservation(timestamp, now)).toBe(false)
  }
})

it('marks a cluster with any recent observation without changing the highest activity color', () => {
  for (const recent of [true, false]) {
    const icon = clusterIcon({
      getAllChildMarkers: () => [{ options: { severity: 'major', recent: false } }, { options: { severity: 'minor', recent } }],
      getChildCount: () => 2
    })
    expect(icon.options.html).toContain(severityColor('major'))
    expect(icon.options.html.includes('recent-ring')).toBe(recent)
  }
})
