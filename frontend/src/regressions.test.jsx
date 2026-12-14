import React, { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useSavedPlaces, sanitizePlaces, validatePlace } from './useSavedPlaces'
import { useFireFeed } from './useFireFeed'
import { filterFires, groupFires, normalizeConfidence, observationRange, validateFRPRange } from './fireUtils'
import SavedPlacesPanel from './SavedPlacesPanel'
import FWIPanel from './FWIPanel'

const place = { id: 'home', name: 'Home', lat: -33.45, lng: -70.65, radiusKm: 10, notify: true }
const feature = (timestamp = Math.floor(Date.now() / 1000), overrides = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-70.65, -33.45] }, properties: { country: 'Chile', satellite: 'VIIRS Suomi NPP', confidence: 'n', grid_id: 'grid', timestamp, ...overrides } })
const collection = features => ({ type: 'FeatureCollection', features })
beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('saved places', () => {
  it('rejects invalid coordinates/radius and sanitizes corrupt persisted state', () => {
    for (const bad of [{lat:'abc'}, {lat:null}, {lat:''}, {lat:Infinity}, {lat:91}, {lng:181}, {radiusKm:0}, {radiusKm:101}, {name:'   '}]) {
      expect(validatePlace({...place,...bad})).toBeTruthy()
      expect(sanitizePlaces([{...place,...bad}])).toEqual([])
    }
    expect(validatePlace({...place,lat:'0',lng:'0'})).toBeNull()
    expect(sanitizePlaces([place,place])).toHaveLength(1)
    expect(sanitizePlaces({broken:true})).toEqual([])
  })
  it('preserves existing places through StrictMode and a real unmount/remount', () => {
    localStorage.setItem('matta.savedPlaces.v1',JSON.stringify([place]))
    const onAlert = vi.fn()
    const wrapper = ({children}) => <StrictMode>{children}</StrictMode>
    const first = renderHook(() => useSavedPlaces(null,onAlert), {wrapper})
    expect(first.result.current[0]).toEqual([place])
    act(() => first.result.current[1](values => [...values,{...place,id:'work'}]))
    first.unmount()
    const second = renderHook(() => useSavedPlaces(null,onAlert), {wrapper})
    expect(second.result.current[0].map(value => value.id)).toEqual(['home','work'])
  })
  it('alerts after editor closes, deduplicates replay, and never requests permission', () => {
    const notify = vi.fn()
    notify.permission = 'default'
    notify.requestPermission = vi.fn()
    vi.stubGlobal('Notification',notify)
    localStorage.setItem('matta.savedPlaces.v1',JSON.stringify([place]))
    const alert = vi.fn()
    function Harness({fires}) {
      const [places,setPlaces] = useSavedPlaces(fires,alert)
      const [open,setOpen] = useState(true)
      return <><button onClick={() => setOpen(false)}>Close editor</button>{open && <SavedPlacesPanel places={places} setPlaces={setPlaces}/>}</>
    }
    const view = render(<StrictMode><Harness fires={null}/></StrictMode>)
    fireEvent.click(screen.getByText('Close editor'))
    const fires=collection([feature()])
    view.rerender(<StrictMode><Harness fires={fires}/></StrictMode>)
    view.rerender(<StrictMode><Harness fires={{...fires}}/></StrictMode>)
    expect(alert).toHaveBeenCalledTimes(1)
    expect(notify.requestPermission).not.toHaveBeenCalled()
  })
  it('shows actionable validation without adding an invalid place', () => {
    const setPlaces=vi.fn()
    render(<SavedPlacesPanel places={[]} setPlaces={setPlaces}/>)
    fireEvent.click(screen.getByRole('button',{name:'Agregar lugar'}))
    fireEvent.change(screen.getByPlaceholderText('Mi casa, parcela, etc.'),{target:{value:'Home'}})
    fireEvent.change(screen.getByPlaceholderText('-33.44'),{target:{value:'abc'}})
    fireEvent.change(screen.getByPlaceholderText('-70.65'),{target:{value:'-70.65'}})
    fireEvent.click(screen.getByText('Guardar'))
    expect(screen.getByRole('alert').textContent).toContain('latitud')
    expect(setPlaces).not.toHaveBeenCalled()
  })
})

describe('observation semantics', () => {
  it('last hour excludes a five-hour-old observation while playback is explicit', () => {
    const now=1800000000, old=now-5*3600
    const bounds={min:old-3600,max:old}
    const range=observationRange(bounds,100,'1h',now)
    expect(filterFires([feature(old)],{},range)).toEqual([])
    expect(observationRange(bounds,50,'1h',now).max).toBe(old-1800)
  })
  it('distinguishes NOAA-21 from legacy Suomi data and applies MODIS confidence bands', () => {
    expect(filterFires([feature()],{source:'Suomi'})).toHaveLength(1)
    const noaa21 = feature(undefined, { satellite: 'VIIRS NOAA-21' })
    for (const source of ['NOAA-21', 'VIIRS_NOAA21', 'VIIRS_NOAA21_NRT']) {
      expect(filterFires([feature(), noaa21], { source })).toEqual([noaa21])
    }
    for (const [value,want] of [['0','low'],['29','low'],['30','nominal'],['79','nominal'],['80','high'],['93','high'],['100','high'],['h','high'],['n','nominal'],['l','low']]) expect(normalizeConfidence(value)).toBe(want)
    expect(filterFires([feature(undefined,{satellite:'MODIS',confidence:'93'})],{source:'MODIS',confidence:'high'})).toHaveLength(1)
  })
  it('exports playback timestamps as integers and rejects reversed FRP ranges', () => {
    const range = observationRange({min:1792040340,max:1792132920},1,'all',1792150000)
    expect(range.max).toBe(1792041265)
    expect(Number.isInteger(range.min)).toBe(true)
    expect(validateFRPRange({minFrp:100,maxFrp:10})).toBeTruthy()
    expect(validateFRPRange({minFrp:-1,maxFrp:10})).toBeTruthy()
    expect(validateFRPRange({minFrp:100,maxFrp:0})).toBeNull()
  })
  it('counts the same unique grid groups used by map markers', () => {
    const groups=groupFires([feature(100),feature(200),feature(150,{grid_id:'second'})])
    expect(groups).toHaveLength(2)
    expect(groups[0].main.properties.timestamp).toBe(200)
    expect(groups[0].trail).toHaveLength(1)
  })
})

class FakeSocket {
  static OPEN=1
  static instances=[]
  readyState=0
  constructor() { FakeSocket.instances.push(this) }
  open() { this.readyState=1; this.onopen?.() }
  update(data) { this.onmessage?.({data:JSON.stringify({type:'update',payload:data})}) }
  close() { this.readyState=3; this.onclose?.() }
}

describe('fire feed recovery', () => {
  beforeEach(() => { FakeSocket.instances=[]; vi.stubGlobal('WebSocket',FakeSocket) })
  it('accepts HTTP when socket opens but remains silent and polls the stale connection', async () => {
    vi.useFakeTimers()
    const data=collection([feature()])
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>data}))
    const hook=renderHook(() => useFireFeed())
    act(() => FakeSocket.instances[0].open())
    await act(async () => { await Promise.resolve() })
    expect(hook.result.current.fires).toEqual(data)
    await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
    expect(fetch).toHaveBeenCalledTimes(2)
    hook.unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(120000) })
    expect(FakeSocket.instances).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('keeps newer WS data when an older HTTP request finishes and clears errors on recovery', async () => {
    let resolveRequest
    vi.stubGlobal('fetch',vi.fn().mockReturnValue(new Promise(resolve=>{resolveRequest=resolve})))
    const hook=renderHook(() => useFireFeed())
    const current=collection([feature(200)])
    act(() => FakeSocket.instances[0].update(current))
    await act(async () => resolveRequest({ok:true,json:async()=>collection([feature(100)])}))
    expect(hook.result.current.fires).toEqual(current)
    fetch.mockRejectedValueOnce(new Error('offline'))
    await act(async () => hook.result.current.refresh())
    expect(hook.result.current.error).toBeTruthy()
    act(() => FakeSocket.instances[0].update(current))
    expect(hook.result.current.error).toBeNull()
  })
  it('ignores server alert messages: no banner and no browser notification', async () => {
    const notification = vi.fn()
    notification.permission = 'granted'
    notification.requestPermission = vi.fn()
    vi.stubGlobal('Notification', notification)
    const data = collection([feature()])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok:true,json:async()=>data}))
    const hook = renderHook(() => useFireFeed())
    await act(async () => { await Promise.resolve() })
    act(() => FakeSocket.instances[0].onmessage({data:JSON.stringify({type:'alert',payload:{message:'Incendio de alta intensidad'}})}))
    expect(notification).not.toHaveBeenCalled()
    expect(notification.requestPermission).not.toHaveBeenCalled()
    expect(hook.result.current.fires).toEqual(data)
    expect(hook.result.current.error).toBeNull()
  })
  it('polls during disconnection and cancels reconnect after unmount', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')))
    const hook=renderHook(() => useFireFeed())
    await act(async () => { await Promise.resolve() })
    act(() => FakeSocket.instances[0].close())
    await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(3)
    hook.unmount()
    const count=FakeSocket.instances.length
    await act(async () => { await vi.advanceTimersByTimeAsync(120000) })
    expect(FakeSocket.instances).toHaveLength(count)
  })
})

it('FWI selects an available city when Santiago is absent and keeps data after a failed refresh', async () => {
  const data={Talca:{fwi:10,ffmc:85,dmc:20,dc:30,isi:3,danger_class:'Moderado',danger_color:'orange',history_days:90}}
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce({ok:true,json:async()=>data}).mockRejectedValue(new Error('offline')))
  render(<FWIPanel isMobile={false} collapsed={false}/>)
  await waitFor(() => expect(screen.getByRole('combobox').value).toBe('Talca'))
  expect(screen.getByText(/Datos parciales/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Reintentar'}))
  await waitFor(() => expect(screen.getByText(/No se pudo cargar/)).toBeTruthy())
  expect(screen.getByRole('combobox').value).toBe('Talca')
})
