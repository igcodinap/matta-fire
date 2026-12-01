import React, { useState, useEffect, useRef } from 'react'
import Icon from './icons'

// Plain-language danger descriptions for civilians
const getDangerSummary = (dangerClass) => {
  switch (dangerClass?.toLowerCase()) {
    case 'extreme':
    case 'extremo':
      return 'Condiciones extremadamente peligrosas. Evite zonas rurales y forestales.'
    case 'very high':
    case 'muy alto':
      return 'Peligro meteorológico muy alto. Extreme las precauciones al aire libre.'
    case 'high':
    case 'alto':
      return 'Condiciones favorables para incendios. No haga fogatas ni quemas.'
    case 'moderate':
    case 'moderado':
      return 'Peligro meteorológico moderado. Precaución con fuentes de calor al aire libre.'
    default:
      return 'Peligro meteorológico bajo según este índice. Mantenga precauciones básicas.'
  }
}

// What each class has meant: share of CONAF fires of 200 ha or more (1985-2024,
// Valparaíso to La Araucanía) that started on days of that class, at one
// reference point per region. Cutoffs are the same as GetDangerClass (5/12/21/38).
export const getClassHistory = (dangerClass) => {
  switch (dangerClass?.toLowerCase()) {
    case 'extreme':
    case 'extremo':
      return 'Uno de cada cinco incendios de 200 ha o más (20%) empezó en días así, aunque son solo el 1% de los días del año: 20 veces lo normal. En verano, 7,5 veces lo normal de la temporada.'
    case 'very high':
    case 'muy alto':
      return 'Casi dos de cada tres incendios de 200 ha o más (64%) empezaron en días así, aunque son uno de cada cinco días del año.'
    case 'high':
    case 'alto':
      return 'El 13% de los incendios de 200 ha o más empezó en días así (18% de los días del año).'
    case 'moderate':
    case 'moderado':
      return 'El 3% de los incendios de 200 ha o más empezó en días así (13% de los días del año).'
    default:
      return 'Menos del 1% de los incendios de 200 ha o más empezó en días así, aunque son la mitad de los días del año.'
  }
}

// The five FWI classes and the colours the panel draws them in. The API sends two
// nearly identical reds for "Muy Alto" and "Extremo"; Extremo goes beyond red here
// so every class stays distinguishable. The class name is always printed beside it.
export const DANGER_CLASSES = [
  { label: 'Bajo', color: '#22c55e', names: ['bajo', 'low'] },
  { label: 'Moderado', color: '#eab308', names: ['moderado', 'moderate'] },
  { label: 'Alto', color: '#f97316', names: ['alto', 'high'] },
  { label: 'Muy alto', color: '#dc2626', names: ['muy alto', 'very high'] },
  { label: 'Extremo', color: '#a855f7', names: ['extremo', 'extreme'] }
]

const dangerInfo = (dangerClass) => DANGER_CLASSES.find(c => c.names.includes(dangerClass?.toLowerCase()))
const getDangerLabel = (dangerClass) => dangerInfo(dangerClass)?.label || dangerClass || 'Bajo'
const getDangerColor = (dangerClass, fallback) => dangerInfo(dangerClass)?.color || fallback || '#94a3b8'

// The API names cities without accents
const CITY_NAMES = { Chillan: 'Chillán', Concepcion: 'Concepción', Copiapo: 'Copiapó', Valparaiso: 'Valparaíso' }
export const cityName = (key) => CITY_NAMES[key] || key

// FWI drawn on a 0-50 scale; the class cutoffs sit at 5, 12, 21 and 38
const FWI_SCALE_MAX = 50
const getFWIBarWidth = (fwi) => Math.max(0, Math.min((fwi / FWI_SCALE_MAX) * 100, 100))

const getComponentColor = (value, type) => {
  switch (type) {
    case 'ffmc':
      if (value > 90) return '#ef4444'
      if (value > 85) return '#f97316'
      if (value > 80) return '#eab308'
      return '#22c55e'
    case 'dmc':
      if (value > 60) return '#ef4444'
      if (value > 40) return '#f97316'
      if (value > 20) return '#eab308'
      return '#22c55e'
    case 'dc':
      if (value > 400) return '#ef4444'
      if (value > 200) return '#f97316'
      if (value > 100) return '#eab308'
      return '#22c55e'
    case 'isi':
      if (value > 15) return '#ef4444'
      if (value > 10) return '#f97316'
      if (value > 5) return '#eab308'
      return '#22c55e'
    default:
      return '#eab308'
  }
}

function ConditionMeter({ name, hint, width, color, value }) {
  return (
    <div className="component-item">
      <span className="component-name" title={hint}>{name}</span>
      <div className="component-bar-bg" aria-hidden="true">
        <div className="component-bar" style={{ width: `${width}%`, backgroundColor: color }} />
      </div>
      <span className="component-value">{value}</span>
    </div>
  )
}

function FWIPanel({ isMobile, collapsed: controlledCollapsed, onToggle }) {
  const requestRef = useRef(null)
  const [fwiData, setFwiData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selectedCity, setSelectedCity] = useState('Santiago')
  const [internalCollapsed, setInternalCollapsed] = useState(isMobile)
  const collapsed = controlledCollapsed ?? internalCollapsed

  useEffect(() => {
    if (isMobile && controlledCollapsed === undefined) setInternalCollapsed(true)
  }, [isMobile, controlledCollapsed])

  useEffect(() => {
    fetchFWI()
    const interval = setInterval(fetchFWI, 5 * 60 * 1000)
    return () => { clearInterval(interval); requestRef.current?.abort() }
  }, [])

  const fetchFWI = async () => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    const timeout = setTimeout(() => controller.abort(), 60000)
    setLoading(true)
    try {
      setError(null)
      const res = await fetch('/api/fwi', { signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (controller.signal.aborted) return
      setFwiData(data)
      setSelectedCity(current => data[current] ? current : Object.keys(data).sort()[0] || '')
    } catch (err) {
      if (requestRef.current === controller) setError(controller.signal.aborted ? 'La consulta tardó demasiado. Vuelva a intentar.' : err.message)
    } finally {
      clearTimeout(timeout)
      if (requestRef.current === controller) setLoading(false)
    }
  }

  const selectedData = fwiData?.[selectedCity]
  // North to south, the way the country reads
  const cityKeys = Object.keys(fwiData || {}).sort((a, b) =>
    (fwiData[b]?.latitude ?? 0) - (fwiData[a]?.latitude ?? 0) || a.localeCompare(b)
  )
  const selectedColor = selectedData ? getDangerColor(selectedData.danger_class, selectedData.danger_color) : null
  const partialData = selectedData && (selectedData.stale || cityKeys.length < 16)

  const handleToggle = () => {
    if (onToggle) {
      onToggle()
      return
    }
    setInternalCollapsed(prev => !prev)
  }

  return (
    <div className={`fwi-panel ${collapsed ? 'collapsed' : ''} ${loading ? 'loading' : ''}`}>
      <h3 className="panel-heading">
        <button
          type="button"
          className="panel-header-button"
          onClick={handleToggle}
          aria-expanded={!collapsed}
        >
          <span className="panel-icon panel-icon-fwi" aria-hidden="true"><Icon name="gauge" size={17} /></span>
          <span className="panel-heading-text">
            <span className="panel-title">Peligro meteorológico</span>
            <span className="panel-subtitle">{selectedData ? cityName(selectedCity) : 'Índice meteorológico'}</span>
          </span>
          <span className="panel-header-side">
            {selectedData && (
              <span className="danger-chip" style={{ '--class-color': selectedColor }}>
                <span className="dot" aria-hidden="true" />
                {getDangerLabel(selectedData.danger_class)}
              </span>
            )}
            <Icon name="chevron" className="chevron" />
          </span>
        </button>
      </h3>

      {!collapsed && loading && !selectedData && (
        <div className="fwi-loading"><span className="spinner" aria-hidden="true" /> Calculando índice…</div>
      )}

      {!collapsed && !loading && error && (
        <div className="fwi-empty">
          <strong>No se pudo cargar el índice de riesgo</strong>
          <span>Revise la conexión y vuelva a intentar.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchFWI}>Reintentar</button>
        </div>
      )}

      {!collapsed && !loading && !error && !selectedData && (
        <div className="fwi-empty">
          <strong>Sin datos de riesgo disponibles</strong>
          <span>El panel se actualizará cuando haya datos completos de referencia.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchFWI}>Reintentar</button>
        </div>
      )}

      {!collapsed && selectedData && (
        <div className="fwi-content">
          <label className="field">
            <span className="field-label">Ciudad de referencia</span>
            <select value={selectedCity} onChange={(e) => setSelectedCity(e.target.value)}>
              {cityKeys.map(city => (
                <option key={city} value={city}>{cityName(city)}</option>
              ))}
            </select>
          </label>

          {partialData && (
            <p role="status" className="fwi-stale-note">
              <Icon name="alert" size={14} />
              <span>Datos parciales o desactualizados. Se conserva la última estimación disponible.</span>
              <button type="button" className="link-btn" onClick={fetchFWI}>Reintentar</button>
            </p>
          )}

          {/* Today's reading first: class, where it sits on the scale, what it means */}
          <div className="fwi-main" style={{ '--class-color': selectedColor }}>
            <div className="fwi-reading">
              <span className="fwi-class">
                <span className="fwi-class-dot" aria-hidden="true" />
                {getDangerLabel(selectedData.danger_class)}
              </span>
              <span className="fwi-number" title="Índice Meteorológico de Incendios (Fire Weather Index)">
                FWI <strong>{selectedData.fwi}</strong>
              </span>
            </div>
            <div className="fwi-bar-container" aria-hidden="true">
              <div className="fwi-bar" style={{ width: `${getFWIBarWidth(selectedData.fwi)}%` }} />
              {[5, 12, 21, 38].map(cut => (
                <span key={cut} className="fwi-tick" style={{ left: `${(cut / FWI_SCALE_MAX) * 100}%` }} />
              ))}
            </div>
            <div className="fwi-summary">{getDangerSummary(selectedData.danger_class)}</div>
          </div>

          {/* What this class has meant in 40 years of CONAF fires (research: /research/eda-inicial/#clima) */}
          <div className="fwi-history">
            <span className="fwi-history-title">En 40 años de incendios</span>
            <p>{getClassHistory(selectedData.danger_class)}</p>
            <p className="fwi-history-note">
              CONAF 1985–2024, regiones de Valparaíso a La Araucanía, con el índice calculado en un punto de referencia
              por región (no en esta ciudad, así que la clase de hoy aquí puede no coincidir). Son asociaciones, no causas.{' '}
              <a href="/research/eda-inicial/#clima" target="_blank" rel="noopener noreferrer">Ver el análisis</a>
            </p>
          </div>

          {/* Weather the index was computed with — plain language */}
          <div>
            <h4 className="fwi-section-title">Clima usado en el cálculo</h4>
            <div className="fwi-weather">
              <div className="weather-item">
                <span className="weather-label">Temperatura</span>
                <span className="weather-value">{selectedData.temperature}°C</span>
              </div>
              <div className="weather-item">
                <span className="weather-label">Humedad</span>
                <span className="weather-value">{selectedData.humidity}%</span>
              </div>
              <div className="weather-item">
                <span className="weather-label">Viento</span>
                <span className="weather-value">{selectedData.wind_speed} km/h</span>
              </div>
              <div className="weather-item">
                <span className="weather-label">Lluvia 24 h</span>
                <span className="weather-value">{selectedData.precipitation} mm</span>
              </div>
            </div>
          </div>

          {/* Simplified components — Spanish names, no acronyms */}
          <div className="fwi-components">
            <h4 className="fwi-section-title">Detalle de condiciones</h4>
            <ConditionMeter
              name="Pasto y hojas"
              hint="Qué tan seca está la vegetación fina, como pasto y hojas"
              width={Math.min(selectedData.ffmc, 100)}
              color={getComponentColor(selectedData.ffmc, 'ffmc')}
              value={selectedData.ffmc > 85 ? 'Seco' : 'Normal'}
            />
            <ConditionMeter
              name="Suelo orgánico"
              hint="Humedad de la capa orgánica del suelo"
              width={Math.min(selectedData.dmc / 1.5, 100)}
              color={getComponentColor(selectedData.dmc, 'dmc')}
              value={selectedData.dmc > 40 ? 'Seco' : 'Normal'}
            />
            <ConditionMeter
              name="Sequía"
              hint="Nivel de sequía acumulada en la zona"
              width={Math.min(selectedData.dc / 8, 100)}
              color={getComponentColor(selectedData.dc, 'dc')}
              value={selectedData.dc > 200 ? 'Alta' : 'Normal'}
            />
            <ConditionMeter
              name="Propagación"
              hint="Índice relativo bajo condiciones estándar; no estima velocidad real"
              width={Math.min(selectedData.isi / 0.3, 100)}
              color={getComponentColor(selectedData.isi, 'isi')}
              value={selectedData.isi > 10 ? 'Alto' : 'Bajo'}
            />
          </div>

          {/* Every reference city at a glance; choosing one shows its detail above */}
          {cityKeys.length > 1 && (
            <details className="fwi-cities" open>
              <summary>
                <span className="fwi-section-title">Todas las ciudades</span>
                <Icon name="chevron" size={14} className="chevron" />
              </summary>
              <ul>
                {cityKeys.map(city => {
                  const data = fwiData[city]
                  const color = getDangerColor(data.danger_class, data.danger_color)
                  return (
                    <li key={city}>
                      <button
                        type="button"
                        className={`fwi-city-row ${city === selectedCity ? 'selected' : ''}`}
                        aria-pressed={city === selectedCity}
                        onClick={() => setSelectedCity(city)}
                      >
                        <span className="fwi-city-name">{cityName(city)}</span>
                        <span className="fwi-city-bar" aria-hidden="true">
                          <span style={{ width: `${getFWIBarWidth(data.fwi)}%`, backgroundColor: color }} />
                        </span>
                        <span className="fwi-city-class">
                          <span className="dot" style={{ backgroundColor: color }} aria-hidden="true" />
                          {getDangerLabel(data.danger_class)}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}

          <div className="fwi-legend" aria-label="Clases del índice">
            {DANGER_CLASSES.map(item => (
              <div key={item.label} className="legend-item">
                <span className="legend-color" style={{ backgroundColor: item.color }} />
                <span>{item.label}</span>
              </div>
            ))}
          </div>

          <div className="fwi-method">
            <p className="fwi-method-note">Estimación diaria FWI; no es una probabilidad de incendio ni una alerta oficial. Sus clases están contrastadas con 40 años de incendios de CONAF.</p>
            <p className="fwi-method-note">
              {selectedData.valid_at ? `Válido: ${new Date(selectedData.valid_at).toLocaleString('es-CL', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} UTC (mediodía estándar). ` : ''}
              Lluvia de 24 horas al mediodía estándar. Historia: {selectedData.history_days || 0} días; inicialización estimada.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

export default FWIPanel
