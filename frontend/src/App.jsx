import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense, lazy } from 'react'
import AppHeader from './AppHeader'
import ActivityPanel from './ActivityPanel'
import TimeSlider from './TimeSlider'
import FWIPanel from './FWIPanel'
import InfoPanel from './InfoPanel'
import QuemasPanel from './QuemasPanel'
import FilterPanel from './FilterPanel'
import TrustNotice from './TrustNotice'
import SavedPlacesPanel from './SavedPlacesPanel'
import { LayersControl, MapLegend, MapNotice } from './MapOverlays'
import Icon from './icons'
import {
  DEFAULT_FILTERS,
  countActiveFilters,
  exportUrl,
  filterFires,
  groupFires,
  isKnownSource,
  isPeakFireHours,
  normalizeSource,
  validateFRPRange
} from './fireUtils'
import { useSavedPlaces } from './useSavedPlaces'
import { useFireFeed } from './useFireFeed'
import './App.css'

// Phones and small tablets get the stacked layout and bottom sheets
const isMobileDevice = () => window.innerWidth <= 768

// Lazy load heavy Map component (Leaflet is large)
const Map = lazy(() => import('./Map'))

const PEAK_NOTICE_KEY = 'matta.peakNotice.hidden'

const GEOLOCATION_ERRORS = {
  1: 'No se dio permiso para usar su ubicación.',
  2: 'No se pudo determinar su ubicación.',
  3: 'La ubicación tardó demasiado. Intente de nuevo.'
}

const getFireCountry = (properties = {}) =>
  properties.country || (properties.region === 'unknown' ? 'Fuera de Chile' : 'Chile')

function loadStoredFilters() {
  if (typeof window === 'undefined') return { ...DEFAULT_FILTERS }

  try {
    const stored = localStorage.getItem('matta.filters.v1')
    if (!stored) return { ...DEFAULT_FILTERS }
    const filters = { ...DEFAULT_FILTERS, ...JSON.parse(stored) }
    if (normalizeSource(filters.source) === 'VIIRS_SNPP') filters.source = DEFAULT_FILTERS.source
    return filters
  } catch (err) {
    console.error('Failed to parse saved filters:', err)
    return { ...DEFAULT_FILTERS }
  }
}

function getDataTimestamp(data) {
  const timestamp = data?.metadata?.fetched_at || data?.metadata?.last_updated
  const parsed = timestamp ? new Date(timestamp) : null
  return parsed && !Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() > 1970 ? parsed : null
}

function formatDataAge(minutes) {
  if (minutes === null) return ''
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  return `hace ${Math.floor(minutes / 60)} h`
}

const formatClock = date => date?.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function readSession(key) {
  try { return sessionStorage.getItem(key) } catch { return null }
}

function writeSession(key, value) {
  try { sessionStorage.setItem(key, value) } catch { /* The notice simply shows again next visit. */ }
}

// A strip under the header. "collapsible" keeps only the title until the reader asks
// for the explanation, so a long notice does not push the map down on a phone.
function Banner({ tone, icon, title, children, role, onDismiss, collapsible = false }) {
  const [expanded, setExpanded] = useState(false)
  const showBody = !collapsible || expanded
  return (
    <div className={`banner banner-${tone}`} role={role}>
      <Icon name={icon} size={18} className="banner-icon" />
      <p className="banner-text">
        {title && <strong>{title}</strong>}
        {title && ' '}
        {showBody && <span>{children}</span>}
        {!showBody && (
          <button type="button" className="link-btn banner-more" onClick={() => setExpanded(true)}>
            Ver más
          </button>
        )}
      </p>
      {onDismiss && (
        <button type="button" className="banner-dismiss" onClick={onDismiss} aria-label="Ocultar este aviso">
          <Icon name="x" />
        </button>
      )}
    </div>
  )
}

function App() {
  const [theme, setTheme] = useState(() => (typeof window !== 'undefined' && localStorage.getItem('theme')) || 'dark')
  const [showHeatmap, setShowHeatmap] = useState(false)
  const [showClusters, setShowClusters] = useState(true)
  const [showVegetation, setShowVegetation] = useState(false)
  const [vegetationStatus, setVegetationStatus] = useState('loading')
  const [vegetationAttempt, setVegetationAttempt] = useState(0)
  const [alerts, setAlerts] = useState([])
  const alertSeq = useRef(0)
  const [timeRange, setTimeRange] = useState(() => ({ min: 0, max: Infinity }))
  const [currentHour, setCurrentHour] = useState(() => new Date().getHours())
  const [isMobile, setIsMobile] = useState(isMobileDevice)
  const [activeSidePanel, setActiveSidePanel] = useState('activity')
  const mapWrapper = useRef(null)
  const [regions, setRegions] = useState({})
  const [filters, setFilters] = useState(loadStoredFilters)
  // Map tools open one at a time: 'filters' | 'places' | 'sources'
  const [openTool, setOpenTool] = useState(null)
  const toolButtons = useRef({})
  const [legendOpen, setLegendOpen] = useState(() => !isMobileDevice())
  const [peakNoticeHidden, setPeakNoticeHidden] = useState(() => readSession(PEAK_NOTICE_KEY) === '1')
  // Saved-place map picking: user clicks the map to set lat/lng
  const [pickingPlace, setPickingPlace] = useState(false)
  const [placeDraft, setPlaceDraft] = useState(null)
  // Requests to move the map (whole country, a saved place, the user's location)
  const [viewRequest, setViewRequest] = useState(null)
  const [userLocation, setUserLocation] = useState(null)
  const [mapMessage, setMapMessage] = useState(null)
  // Ticking clock for staleness display
  const [now, setNow] = useState(() => Date.now())

  const handlePlaceAlert = useCallback(alert => {
    alertSeq.current += 1
    const id = alertSeq.current
    setAlerts(prev => [{ ...alert, id }, ...prev.slice(0, 9)])
  }, [])
  const { fires, loading, error, wsConnected, refresh } = useFireFeed()
  const [savedPlaces, setSavedPlaces, storageError] = useSavedPlaces(fires, handlePlaceAlert)
  const lastUpdated = useMemo(() => (fires ? getDataTimestamp(fires) : null), [fires])

  // Update current hour every minute for time-based risk indicators,
  // and tick the staleness clock every 30s so "hace X min" stays honest
  useEffect(() => {
    const interval = setInterval(() => setCurrentHour(new Date().getHours()), 60000)
    const tick = setInterval(() => setNow(Date.now()), 30000)
    return () => {
      clearInterval(interval)
      clearInterval(tick)
    }
  }, [])

  useEffect(() => {
    const handleResize = () => setIsMobile(isMobileDevice())
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Keep the page background and the browser chrome in the chosen theme
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#182035' : '#ffffff')
  }, [theme])

  const filterError = validateFRPRange(filters)
  const activeFilterCount = countActiveFilters(filters)

  // Client-side filtering combining all filters.
  // Everything the user sees (map, counts, indicators) derives from THIS set,
  // so the numbers always match the map.
  const filteredFires = useMemo(() => {
    if (!fires?.features) return null

    const filtered = filterFires(fires.features, filters, timeRange, fires.metadata)

    return {
      ...fires,
      features: filtered,
      metadata: {
        ...fires.metadata,
        total_count: filtered.length,
        totalCount: filtered.length
      }
    }
  }, [fires, filters, timeRange])

  const filteredGroups = useMemo(() => groupFires(filteredFires?.features), [filteredFires])
  const latestObservation = useMemo(() => filteredFires?.features.reduce(
    (latest, feature) => Math.max(latest, feature.properties.timestamp || 0), 0
  ), [filteredFires])

  // Calculate risk indicators from the VISIBLE fire set
  const riskIndicators = useMemo(() => {
    const peakHours = isPeakFireHours()

    let hasHighWind = false
    let windKnown = false
    let maxWindSpeed = 0
    let majorFiresCount = 0
    let chileFiresCount = 0
    const knownDetections = (filteredFires?.features || []).filter(f => isKnownSource(f.properties)).length

    filteredGroups.forEach(({ main: f }) => {
      const props = f.properties
      if (getFireCountry(props) !== 'Chile') return
      // Industry, volcanoes, desert and sea are not fire activity
      if (isKnownSource(props)) return

      chileFiresCount++
      if (props.wind_available || props.wind_speed > 0) windKnown = true
      if (props.wind_speed >= 20) hasHighWind = true
      if (props.wind_speed > maxWindSpeed) maxWindSpeed = props.wind_speed
      if (props.severity === 'major' || props.severity === 'significant') majorFiresCount++
    })

    return { peakHours, hasHighWind, windKnown, maxWindSpeed, majorFiresCount, chileFiresCount, knownDetections }
    // currentHour re-evaluates the peak hours every minute
  }, [filteredFires, filteredGroups, currentHour])

  const sidePanelStatus = useMemo(() => {
    if (riskIndicators.hasHighWind) {
      return { label: 'Viento alto', detail: `${riskIndicators.maxWindSpeed.toFixed(0)} km/h máx.`, tone: 'warning', icon: 'alert' }
    }
    if (riskIndicators.peakHours) {
      return { label: 'Horario de mayor riesgo', detail: '12:00–18:00', tone: 'warning', icon: 'sun' }
    }
    return { label: 'Vigilancia', detail: 'grupos observados', tone: 'stable', icon: 'clock' }
  }, [riskIndicators])

  const toggleSidePanel = useCallback(panel => {
    setActiveSidePanel(prev => (prev === panel ? null : panel))
  }, [])

  // Legend "¿Por qué hay puntos en gris?": open the Info panel at its explanation
  const [knownExplainRequest, setKnownExplainRequest] = useState(0)
  const explainKnownSources = useCallback(() => {
    setActiveSidePanel('info')
    setKnownExplainRequest(n => n + 1)
  }, [])

  // Fetch regions once
  useEffect(() => {
    fetch('/api/regions')
      .then(r => r.json())
      .then(data => {
        if (data?.body) setRegions(data.body)
        else if (data) setRegions(data)
      })
      .catch(console.error)
  }, [])

  // Save filters to localStorage
  useEffect(() => {
    localStorage.setItem('matta.filters.v1', JSON.stringify(filters))
  }, [filters])

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const newTheme = prev === 'dark' ? 'light' : 'dark'
      localStorage.setItem('theme', newTheme)
      return newTheme
    })
  }, [])

  const dismissAlert = useCallback(id => {
    setAlerts(prev => prev.filter(alert => alert.id !== id))
  }, [])

  // Map tools: one open at a time, Escape or the close button returns focus to its toolbar button
  const toggleTool = useCallback(tool => {
    setOpenTool(current => (current === tool ? null : tool))
    setPickingPlace(false)
  }, [])

  const closeTool = useCallback(() => {
    setPickingPlace(false)
    setOpenTool(null)
    if (openTool) toolButtons.current[openTool]?.focus()
  }, [openTool])

  useEffect(() => {
    if (!openTool) return undefined
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (pickingPlace) setPickingPlace(false)
      else closeTool()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openTool, pickingPlace, closeTool])

  // Saved-place map picking flow
  const handleStartPlacePick = useCallback(() => setPickingPlace(true), [])
  const handleCancelPlacePick = useCallback(() => setPickingPlace(false), [])

  const handleMapClick = useCallback(latlng => {
    if (!pickingPlace) return
    setPlaceDraft({ lat: latlng.lat.toFixed(5), lng: latlng.lng.toFixed(5) })
    setPickingPlace(false)
  }, [pickingPlace])

  const showAllChile = useCallback(() => setViewRequest({ kind: 'chile', nonce: Date.now() }), [])

  const focusArea = useCallback((lat, lng, radiusKm) => {
    setViewRequest({ kind: 'area', lat, lng, radiusKm, nonce: Date.now() })
  }, [])

  const focusObservation = (lat, lng) => {
    if (openTool) closeTool()
    if (isMobile) mapWrapper.current?.scrollIntoView?.({ block: 'start' })
    focusArea(lat, lng, 2)
  }

  const focusPlace = useCallback(place => {
    focusArea(place.lat, place.lng, place.radiusKm)
    // On a phone the sheet covers the map: close it to show the place
    if (isMobile) closeTool()
  }, [focusArea, isMobile, closeTool])

  const locateUser = useCallback(() => {
    if (!navigator.geolocation) {
      setMapMessage({ text: 'Este navegador no permite conocer su ubicación.' })
      return
    }
    setMapMessage({ text: 'Buscando su ubicación…', busy: true })
    navigator.geolocation.getCurrentPosition(
      position => {
        const { latitude: lat, longitude: lng, accuracy } = position.coords
        setUserLocation({ lat, lng, accuracy })
        focusArea(lat, lng, 30)
        setMapMessage(null)
      },
      err => setMapMessage({ text: GEOLOCATION_ERRORS[err.code] || GEOLOCATION_ERRORS[2] }),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    )
  }, [focusArea])

  // Map messages fade after a few seconds, except while a search is running
  useEffect(() => {
    if (!mapMessage || mapMessage.busy) return undefined
    const timer = setTimeout(() => setMapMessage(null), 6000)
    return () => clearTimeout(timer)
  }, [mapMessage])

  const toggleVegetation = useCallback(on => {
    setVegetationStatus('loading')
    setShowVegetation(on)
    // A new layer needs its key: open the legend that explains it
    if (on) setLegendOpen(true)
  }, [])

  const retryVegetation = useCallback(() => {
    setVegetationStatus('loading')
    setVegetationAttempt(n => n + 1)
  }, [])

  const resetFilters = useCallback(() => setFilters({ ...DEFAULT_FILTERS }), [])

  const hidePeakNotice = useCallback(() => {
    setPeakNoticeHidden(true)
    writeSession(PEAK_NOTICE_KEY, '1')
  }, [])

  // Data freshness — the single most important trust signal in this app
  const dataAgeMinutes = useMemo(() => {
    if (!lastUpdated) return null
    return Math.max(0, Math.floor((now - lastUpdated.getTime()) / 60000))
  }, [now, lastUpdated])

  // Refresh cadence is 1 min; anything older than 3 min means the pipe is stale
  const isStale = dataAgeMinutes !== null && dataAgeMinutes >= 3

  let statusLine
  if (loading && !fires) {
    statusLine = <span>Cargando datos…</span>
  } else if (!fires?.features) {
    statusLine = <span>{error ? `Error: ${error}` : 'Sin datos'}</span>
  } else {
    const observationAge = latestObservation
      ? formatDataAge(Math.floor((now / 1000 - latestObservation) / 60))
      : 'sin datos'
    statusLine = (
      <>
        <span>Consulta {formatClock(lastUpdated) || 'pendiente'}{dataAgeMinutes !== null && ` (${formatDataAge(dataAgeMinutes)})`}</span>
        <span>Última observación {observationAge}</span>
        {error && <span className="status-error">{error}</span>}
      </>
    )
  }

  const detectionCount = filteredFires?.features.length || 0
  const knownNote = riskIndicators.knownDetections > 0 ? ` (${riskIndicators.knownDetections} en fuentes conocidas)` : ''
  const downloads = filterError ? null : { csv: exportUrl('csv', filters, timeRange), geojson: exportUrl('geojson', filters, timeRange) }
  const noMatches = Boolean(fires?.features) && detectionCount === 0

  return (
    <div className={`app-container ${theme}`}>
      <AppHeader
        isMobile={isMobile}
        theme={theme}
        onToggleTheme={toggleTheme}
        wsConnected={wsConnected}
        isStale={isStale}
        statusLine={statusLine}
        openTool={openTool}
        onToggleTool={toggleTool}
        toolButtons={toolButtons}
        activeFilterCount={activeFilterCount}
        placesCount={savedPlaces.length}
        downloads={downloads}
        downloadError={filterError}
      />

      {fires?.metadata?.partial && (
        <Banner tone="info" icon="info" role="status">
          NASA FIRMS: algunas fuentes no están disponibles. Se conservan sus observaciones recientes.
        </Banner>
      )}
      {filterError && (
        <Banner tone="error" icon="alert" role="alert">{filterError} Corrija los filtros para descargar.</Banner>
      )}
      {storageError && <Banner tone="info" icon="alert" role="alert">{storageError}</Banner>}

      {/* Stale data warning — a dead feed must degrade loudly */}
      {isStale && (
        <Banner tone="critical" icon="clock" role="alert" title="Datos desactualizados.">
          {wsConnected
            ? `Sin datos nuevos ${formatDataAge(dataAgeMinutes)}. Los focos mostrados pueden haber cambiado.`
            : `Sin conexión en vivo. Mostrando datos de las ${formatClock(lastUpdated)} (${formatDataAge(dataAgeMinutes)}).`}
        </Banner>
      )}

      {/* Peak hours: context, not an alarm. It can be hidden for this visit;
          the side panel keeps showing the condition. */}
      {riskIndicators.peakHours && !peakNoticeHidden && (
        <Banner tone="warning" icon="sun" title="Horario de mayor riesgo (12:00–18:00)." onDismiss={hidePeakNotice} collapsible={isMobile}>
          El 70% de los incendios de 200 ha o más empezó en este horario (CONAF 1985–2024), cuando el aire está más seco. No es una predicción de incendio.
        </Banner>
      )}

      <main className="main-content">
        <section className="map-wrapper" aria-label="Mapa de detecciones satelitales" ref={mapWrapper}>
          {fires && (
            <TimeSlider
              fires={fires}
              now={now}
              isMobile={isMobile}
              onTimeRangeChange={setTimeRange}
            />
          )}
          <div className={`map-container ${pickingPlace ? 'is-picking' : ''}`}>
            <Suspense fallback={<MapNotice kind="loading">Cargando mapa…</MapNotice>}>
              <Map
                groups={filteredGroups}
                now={now}
                theme={theme}
                showHeatmap={showHeatmap}
                showClusters={showClusters}
                showVegetation={showVegetation}
                savedPlaces={savedPlaces}
                onMapClick={handleMapClick}
                vegetationAttempt={vegetationAttempt}
                onVegetationStatus={setVegetationStatus}
                viewRequest={viewRequest}
                userLocation={userLocation}
              />
            </Suspense>

            <div className="map-controls">
              <LayersControl
                showHeatmap={showHeatmap}
                onHeatmapChange={setShowHeatmap}
                showClusters={showClusters}
                onClustersChange={setShowClusters}
                showVegetation={showVegetation}
                onVegetationChange={toggleVegetation}
              />
              <button type="button" className="map-control-btn" onClick={showAllChile} aria-label="Ver todo Chile" title="Ver todo Chile">
                <Icon name="expand" size={18} />
              </button>
              <button type="button" className="map-control-btn" onClick={locateUser} aria-label="Ir a mi ubicación" title="Ir a mi ubicación">
                <Icon name="locate" size={18} />
              </button>
            </div>

            {loading && !fires && <MapNotice kind="loading">Cargando datos satelitales…</MapNotice>}
            {!loading && !fires && error && (
              <MapNotice kind="error" action={refresh ? { label: 'Reintentar', onClick: refresh } : null}>
                No se pudieron cargar las detecciones. {error}
              </MapNotice>
            )}
            {noMatches && (
              <MapNotice kind="empty" action={activeFilterCount > 0 ? { label: 'Limpiar filtros', onClick: resetFilters } : null}>
                {activeFilterCount > 0
                  ? 'Ninguna detección coincide con los filtros.'
                  : 'Sin detecciones en el período seleccionado.'}
              </MapNotice>
            )}
            {mapMessage && <div className="map-toast" role="status">{mapMessage.text}</div>}

            {/* Saved-place alerts sit over the map, never over the 132 button */}
            {alerts.length > 0 && (
              <div className="alerts-container" role="log" aria-live="polite" aria-label="Alertas de lugares guardados">
                {alerts.map(alert => {
                  const coordinates = alert.feature?.geometry?.coordinates
                  return (
                    <div key={alert.id} className="alert-item" role="alert">
                      <span className="alert-icon" aria-hidden="true"><Icon name="flame" size={18} /></span>
                      <span className="alert-message">{alert.message}</span>
                      {coordinates && (
                        <button type="button" className="alert-action" onClick={() => focusArea(coordinates[1], coordinates[0], 5)}>
                          Ver
                        </button>
                      )}
                      <button type="button" className="alert-dismiss" onClick={() => dismissAlert(alert.id)} aria-label="Descartar alerta">
                        <Icon name="x" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            <MapLegend
              heatmap={showHeatmap}
              open={legendOpen}
              onToggle={() => setLegendOpen(value => !value)}
              knownCount={riskIndicators.knownDetections}
              onExplainKnown={explainKnownSources}
              vegetation={showVegetation ? { status: vegetationStatus, onRetry: retryVegetation } : null}
            />

            {openTool && isMobile && !pickingPlace && (
              <div className="sheet-backdrop" onClick={closeTool} aria-hidden="true" />
            )}
            {openTool === 'filters' && (
              <FilterPanel
                filters={filters}
                setFilters={setFilters}
                regions={regions}
                resultCount={detectionCount}
                onClose={closeTool}
              />
            )}
            {openTool === 'places' && (
              <SavedPlacesPanel
                places={savedPlaces}
                setPlaces={setSavedPlaces}
                draftCoords={placeDraft}
                pickingPlace={pickingPlace}
                onStartPlacePick={handleStartPlacePick}
                onCancelPlacePick={handleCancelPlacePick}
                onFocusPlace={focusPlace}
                onClose={closeTool}
              />
            )}
            {openTool === 'sources' && <TrustNotice metadata={fires?.metadata} onClose={closeTool} />}
          </div>
        </section>

        <aside className="side-panels" aria-label="Panel lateral de emergencia y riesgo">
          <div className="side-panel-overview">
            <div className="side-panel-title-row">
              <div className="side-panel-heading">
                <h2 className="side-panel-kicker">Actividad en Chile</h2>
                <div className={`condition-chip ${sidePanelStatus.tone}`}>
                  <Icon name={sidePanelStatus.icon} size={14} />
                  <span><strong>{sidePanelStatus.label}</strong> · {sidePanelStatus.detail}</span>
                </div>
              </div>
              <a className="side-panel-call" href="tel:132" aria-label="Llamar al 132 Bomberos">
                <span className="side-panel-call-icon" aria-hidden="true"><Icon name="phone" size={15} /></span>
                <span className="side-panel-call-text">
                  <strong>132</strong>{' '}
                  <small>Bomberos</small>
                </span>
              </a>
            </div>

            <div className="kpi-grid">
              <div className="kpi" role="group" aria-label="Grupos de detecciones">
                <span className="kpi-value">{filteredFires ? riskIndicators.chileFiresCount : '—'}</span>
                <span className="kpi-label">Grupos de detecciones<br /><small>Sin fuentes conocidas</small></span>
              </div>
              <div className={`kpi ${riskIndicators.majorFiresCount > 0 ? 'is-notable' : ''}`} role="group" aria-label="Con actividad alta o muy alta">
                <span className="kpi-value">{filteredFires ? riskIndicators.majorFiresCount : '—'}</span>
                <span className="kpi-label">Con actividad alta o muy alta</span>
              </div>
            </div>
            {filteredFires && (
              <details className="kpi-caption">
                <summary>Desglose del mapa</summary>
                <p>{detectionCount} {detectionCount === 1 ? 'detección' : 'detecciones'}{knownNote} en {filteredGroups.length} {filteredGroups.length === 1 ? 'cuadrícula' : 'cuadrículas'} según los filtros.
                  Una cuadrícula puede reunir varias detecciones. Los grupos no equivalen a incendios confirmados.</p>
                <p>Viento máximo de referencia en Chile · {riskIndicators.windKnown ? `${riskIndicators.maxWindSpeed.toFixed(0)} km/h` : 'sin datos'}</p>
              </details>
            )}
          </div>

          <ActivityPanel
            groups={filteredGroups}
            now={now}
            chileOnly={filters.chileOnly}
            loading={loading}
            available={Boolean(filteredFires)}
            collapsed={activeSidePanel !== 'activity'}
            onToggle={() => toggleSidePanel('activity')}
            onLocate={focusObservation}
          />
          <InfoPanel
            collapsed={activeSidePanel !== 'info'}
            onToggle={() => toggleSidePanel('info')}
            knownExplainRequest={knownExplainRequest}
          />
          <FWIPanel
            isMobile={isMobile}
            collapsed={activeSidePanel !== 'risk'}
            onToggle={() => toggleSidePanel('risk')}
          />
          <QuemasPanel
            collapsed={activeSidePanel !== 'burns'}
            onToggle={() => toggleSidePanel('burns')}
          />

          <footer className="side-footer">
            <a className="side-footer-link" href="/research/eda-inicial/" title="Nuevo: análisis de 40 temporadas de incendios CONAF">
              <span className="side-footer-tag">Nuevo</span>
              <span className="side-footer-text">Análisis de 40 temporadas</span>
            </a>
            <p className="side-footer-note">Fuerza Chile 🇨🇱</p>
          </footer>
        </aside>
      </main>
    </div>
  )
}

export default App
