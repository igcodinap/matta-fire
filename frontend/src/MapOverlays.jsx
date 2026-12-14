import React, { useCallback, useRef, useState } from 'react'
import Icon from './icons'
import { useDismiss } from './Menu'
import { RECENT_HOURS, SEVERITY_LEVELS } from './fireUtils'

// ESA WorldCover 2020 classes where a fire can start or that help read the layer
const WORLDCOVER_CLASSES = [
  { label: 'Árboles', color: '#006400' },
  { label: 'Matorral', color: '#ffbb22' },
  { label: 'Pastizal', color: '#ffff4c' },
  { label: 'Cultivos', color: '#f096ff' },
  { label: 'Zona urbana', color: '#fa0000' },
  { label: 'Suelo desnudo', color: '#b4b4b4' }
]

function VegetationKey({ status, onRetry }) {
  return (
    <div className="map-legend-section">
      <div className="map-legend-subtitle">Cobertura del suelo · ESA WorldCover 2020</div>
      <div className="map-legend-swatches">
        {WORLDCOVER_CLASSES.map(item => (
          <span key={item.label} className="map-legend-swatch">
            <span className="swatch" style={{ backgroundColor: item.color }} aria-hidden="true" />
            {item.label}
          </span>
        ))}
      </div>
      <small>Muestra la vegetación de 2020; no mide humedad ni combustible actual.</small>
      {status === 'loading' && <small className="map-legend-status">Cargando capa…</small>}
      {status === 'error' && (
        <small className="map-legend-status error">
          La capa no se pudo cargar por completo.{' '}
          <button type="button" className="link-btn" onClick={onRetry}>Reintentar</button>
        </small>
      )}
    </div>
  )
}

// Legend over the map. Collapsible so it never hides the map on a phone.
export function MapLegend({ heatmap, open, onToggle, knownCount = 0, onExplainKnown, vegetation }) {
  const title = heatmap ? 'Mapa de calor' : 'Actividad satelital por cuadrícula'
  return (
    <div className={`map-legend ${open ? 'is-open' : 'is-closed'}`}>
      <button type="button" className="map-legend-toggle" aria-expanded={open} onClick={onToggle}>
        {!open && !heatmap && (
          <span className="map-legend-mini" aria-hidden="true">
            {SEVERITY_LEVELS.map(level => <span key={level.key} style={{ backgroundColor: level.color }} />)}
          </span>
        )}
        <span className="map-legend-title">{open ? title : 'Leyenda'}</span>
        <Icon name="chevron" size={14} className="chevron" />
      </button>

      {open && (
        <div className="map-legend-body">
          {heatmap ? (
            <>
              <div className="map-legend-heat" aria-hidden="true" />
              <div className="map-legend-heat-labels"><span>Menos</span><span>Más potencia (FRP)</span></div>
              <p className="map-legend-note">Zonas de concentración de focos. No incluye fuentes de calor conocidas (industria, volcanes).</p>
            </>
          ) : (
            <>
              {SEVERITY_LEVELS.map(level => (
                <div key={level.key} className="map-legend-item">
                  <span className="map-legend-dot" style={{ backgroundColor: level.color }} />
                  <span>{level.label}</span>
                </div>
              ))}
              <div className="map-legend-item map-legend-recent">
                <span className="dot recent-ring" aria-hidden="true" />
                <span>Observación en las últimas {RECENT_HOURS} h</span>
              </div>
              <div className="map-legend-item map-legend-known">
                <span className="map-legend-diamond" aria-hidden="true" />
                <span>
                  Fuente de calor conocida
                  <small>{knownCount > 0 && <strong>{knownCount} {knownCount === 1 ? 'detección' : 'detecciones'} · </strong>}Industria, volcán u otra fuente habitual</small>
                </span>
              </div>
              {onExplainKnown && (
                <button type="button" className="map-legend-explain" onClick={onExplainKnown}>
                  ¿Por qué hay puntos en gris?
                </button>
              )}
            </>
          )}
          {vegetation && <VegetationKey status={vegetation.status} onRetry={vegetation.onRetry} />}
        </div>
      )}
    </div>
  )
}

// Map layers: points or heatmap, clustering and the vegetation overlay
export function LayersControl({ showHeatmap, onHeatmapChange, showClusters, onClustersChange, showVegetation, onVegetationChange }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const button = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(root, open, close, button)
  const changed = showHeatmap || showVegetation

  return (
    <div className="layers-control" ref={root}>
      <button
        ref={button}
        type="button"
        className={`map-control-btn ${open ? 'active' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        title="Capas del mapa"
      >
        <Icon name="layers" size={18} />
        <span className="map-control-label">Capas</span>
        {changed && <span className="map-control-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="layers-popover">
          <fieldset className="segmented">
            <legend className="layers-heading">Vista</legend>
            <label>
              <input type="radio" name="map-view" checked={!showHeatmap} onChange={() => onHeatmapChange(false)} />
              <span>Puntos</span>
            </label>
            <label>
              <input type="radio" name="map-view" checked={showHeatmap} onChange={() => onHeatmapChange(true)} />
              <span>Mapa de calor</span>
            </label>
          </fieldset>
          <label className={`switch-row ${showHeatmap ? 'is-disabled' : ''}`}>
            <input type="checkbox" role="switch" className="switch" checked={showClusters} disabled={showHeatmap} onChange={event => onClustersChange(event.target.checked)} />
            <span>
              Agrupar puntos cercanos
              <small>Une los grupos cercanos para leer mejor el mapa</small>
            </span>
          </label>
          <label className="switch-row">
            <input type="checkbox" role="switch" className="switch" checked={showVegetation} onChange={event => onVegetationChange(event.target.checked)} />
            <span>
              Vegetación
              <small>Zonas con vegetación que puede arder (ESA WorldCover)</small>
            </span>
          </label>
        </div>
      )}
    </div>
  )
}

// Loading, error and empty states shown over the map
export function MapNotice({ kind, children, action }) {
  return (
    <div className={`map-notice map-notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {kind === 'loading' && <span className="spinner" aria-hidden="true" />}
      {kind === 'error' && <Icon name="alert" size={18} className="map-notice-icon" />}
      <span>{children}</span>
      {action && <button type="button" className="btn btn-secondary btn-sm" onClick={action.onClick}>{action.label}</button>}
    </div>
  )
}
