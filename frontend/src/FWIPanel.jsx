import React, { useState, useEffect, useRef } from 'react'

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
      return 'Peligro meteorológico moderado. Precaucion con fuentes de calor al aire libre.'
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

const getDangerLabel = (dangerClass) => {
  switch (dangerClass?.toLowerCase()) {
    case 'extreme': return 'Extremo'
    case 'very high': return 'Muy Alto'
    case 'high': return 'Alto'
    case 'moderate': return 'Moderado'
    case 'low': return 'Bajo'
    default: return dangerClass || 'Bajo'
  }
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

  const handleToggle = () => {
    if (onToggle) {
      onToggle()
      return
    }
    setInternalCollapsed(prev => !prev)
  }

  const getFWIBarWidth = (fwi) => {
    return Math.min((fwi / 50) * 100, 100)
  }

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
      case 'bui':
        if (value > 80) return '#ef4444'
        if (value > 40) return '#f97316'
        if (value > 20) return '#eab308'
        return '#22c55e'
      default:
        return '#eab308'
    }
  }

  return (
    <div className={`fwi-panel ${collapsed ? 'collapsed' : ''} ${loading ? 'loading' : ''}`}>
      <button
        type="button"
        className="fwi-header panel-header-button"
        onClick={handleToggle}
        aria-expanded={!collapsed}
      >
        <h3>
          <span>
            <span className="panel-title">Peligro meteorológico</span>
            <span className="panel-subtitle">{selectedData ? selectedCity : 'Indice meteorologico'}</span>
          </span>
          {selectedData && (
            <span
              className="fwi-badge"
              style={{ backgroundColor: selectedData.danger_color }}
            >
              {getDangerLabel(selectedData.danger_class)}
            </span>
          )}
        </h3>
        <span className="panel-header-side">
          {selectedData && <span className="panel-header-meta" title="Indice de Clima de Fuego (FWI)">FWI {selectedData.fwi}</span>}
          <span className="collapse-icon">{collapsed ? '▶' : '▼'}</span>
        </span>
      </button>

      {!collapsed && loading && (
        <div className="fwi-loading">Calculando indice...</div>
      )}

      {!collapsed && !loading && error && (
        <div className="fwi-empty">
          <strong>No se pudo cargar el indice de riesgo</strong>
          <span>Revise la conexion con el backend y vuelva a intentar.</span>
          <button type="button" onClick={fetchFWI}>Reintentar</button>
        </div>
      )}

      {!collapsed && !loading && !error && !selectedData && (
        <div className="fwi-empty">
          <strong>Sin datos de riesgo disponibles</strong>
          <span>El panel se actualizará cuando haya datos completos de referencia.</span>
          <button type="button" onClick={fetchFWI}>Reintentar</button>
        </div>
      )}

      {!collapsed && selectedData && (
        <div className="fwi-content">
          {/* City Selector */}
          <div className="fwi-city-select">
            <label className="fwi-city-label">Ciudad de referencia</label>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
            >
              {Object.keys(fwiData || {}).sort().map(city => (
                <option key={city} value={city}>{city}</option>
              ))}
            </select>
          </div>

          <p className="fwi-method-note">Estimación diaria FWI; no es una probabilidad de incendio ni una alerta oficial. Sus clases están contrastadas con 40 años de incendios de CONAF.</p>
          <p className="fwi-method-note">{selectedData.valid_at ? `Válido: ${new Date(selectedData.valid_at).toLocaleString('es-CL', { timeZone: 'UTC' }) + ' UTC'}. ` : ''}Historia: {selectedData.history_days || 0} días; inicialización estimada.</p>
          {(selectedData.stale || Object.keys(fwiData || {}).length < 16) && <p role="status" className="fwi-method-note">Datos parciales o desactualizados. Se conserva la última estimación disponible. <button onClick={fetchFWI}>Reintentar</button></p>}
          {/* Main FWI Display */}
          <div className="fwi-main">
            <div className="fwi-value" style={{ color: selectedData.danger_color }}>
              {getDangerLabel(selectedData.danger_class)}
            </div>
            <div className="fwi-bar-container">
              <div
                className="fwi-bar"
                style={{
                  width: `${getFWIBarWidth(selectedData.fwi)}%`,
                  backgroundColor: selectedData.danger_color
                }}
              />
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

          {/* Weather conditions — plain language */}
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
              <span className="weather-label">Lluvia (24 h al mediodía estándar)</span>
              <span className="weather-value">{selectedData.precipitation} mm</span>
            </div>
          </div>

          {/* Simplified components — Spanish names, no acronyms */}
          <div className="fwi-components">
            <h4>Detalle de condiciones</h4>

            <div className="component-item">
              <span className="component-name" title="Que tan seca esta la vegetacion fina como pasto y hojas">
                Pasto y hojas
              </span>
              <div className="component-bar-bg">
                <div
                  className="component-bar"
                  style={{
                    width: `${selectedData.ffmc}%`,
                    backgroundColor: getComponentColor(selectedData.ffmc, 'ffmc')
                  }}
                />
              </div>
              <span className="component-value">{selectedData.ffmc > 85 ? 'Seco' : 'Normal'}</span>
            </div>

            <div className="component-item">
              <span className="component-name" title="Humedad de la capa organica del suelo">
                Suelo organico
              </span>
              <div className="component-bar-bg">
                <div
                  className="component-bar"
                  style={{
                    width: `${Math.min(selectedData.dmc / 1.5, 100)}%`,
                    backgroundColor: getComponentColor(selectedData.dmc, 'dmc')
                  }}
                />
              </div>
              <span className="component-value">{selectedData.dmc > 40 ? 'Seco' : 'Normal'}</span>
            </div>

            <div className="component-item">
              <span className="component-name" title="Nivel de sequia acumulada en la zona">
                Sequia
              </span>
              <div className="component-bar-bg">
                <div
                  className="component-bar"
                  style={{
                    width: `${Math.min(selectedData.dc / 8, 100)}%`,
                    backgroundColor: getComponentColor(selectedData.dc, 'dc')
                  }}
                />
              </div>
              <span className="component-value">{selectedData.dc > 200 ? 'Alta' : 'Normal'}</span>
            </div>

            <div className="component-item">
              <span className="component-name" title="Índice relativo bajo condiciones estándar; no estima velocidad real">
                Índice de propagación
              </span>
              <div className="component-bar-bg">
                <div
                  className="component-bar"
                  style={{
                    width: `${Math.min(selectedData.isi / 0.3, 100)}%`,
                    backgroundColor: getComponentColor(selectedData.isi, 'isi')
                  }}
                />
              </div>
              <span className="component-value">{selectedData.isi > 10 ? 'Alto' : 'Bajo'}</span>
            </div>
          </div>

          {/* Legend */}
          <div className="fwi-legend">
            <div className="legend-item">
              <span className="legend-color" style={{ backgroundColor: '#22c55e' }}></span>
              <span>Bajo</span>
            </div>
            <div className="legend-item">
              <span className="legend-color" style={{ backgroundColor: '#eab308' }}></span>
              <span>Moderado</span>
            </div>
            <div className="legend-item">
              <span className="legend-color" style={{ backgroundColor: '#f97316' }}></span>
              <span>Alto</span>
            </div>
            <div className="legend-item">
              <span className="legend-color" style={{ backgroundColor: '#ef4444' }}></span>
              <span>Muy Alto</span>
            </div>
            <div className="legend-item">
              <span className="legend-color" style={{ backgroundColor: '#dc2626' }}></span>
              <span>Extremo</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default FWIPanel
