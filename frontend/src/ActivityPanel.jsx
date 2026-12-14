import React from 'react'
import { formatAge, formatDetectionTime, isKnownSource, isRecentObservation, severityLevel } from './fireUtils'
import Icon from './icons'

// Show one location per region so a single satellite pass cannot fill the list.
function latestByRegion(groups, now) {
  const latest = new Map()
  for (const { main } of groups) {
    const p = main.properties
    if (isKnownSource(p) || !Number.isFinite(p.timestamp) || p.timestamp <= 0 || p.timestamp * 1000 > now) continue
    const location = p.country === 'Chile' ? p.region_name || p.region || 'Chile' : p.country || 'Fuera de Chile'
    if (!latest.has(location) || p.timestamp > latest.get(location).properties.timestamp) {
      latest.set(location, main)
    }
  }
  return [...latest].sort(([, a], [, b]) => b.properties.timestamp - a.properties.timestamp)
}

export default function ActivityPanel({ groups, now, collapsed, onToggle, onLocate, chileOnly, loading, available }) {
  const locations = collapsed ? [] : latestByRegion(groups, now)
  return (
    <section className={`activity-panel ${collapsed ? 'collapsed' : ''}`} aria-label="Actividad satelital">
      <h3 className="panel-heading">
        <button type="button" className="panel-header-button" aria-expanded={!collapsed} onClick={onToggle}>
          <span className="panel-icon panel-icon-activity"><Icon name="clock" size={17} /></span>
          <span className="panel-heading-text">
            <span className="panel-title">Últimas observaciones</span>
            <span className="panel-subtitle">Un grupo por región{!chileOnly && ' o país'} · sin fuentes conocidas</span>
          </span>
          <Icon name="chevron" className="chevron" />
        </button>
      </h3>
      {!collapsed && <div className="activity-content">
        {!locations.length && (
          <p>{loading ? 'Cargando detecciones…' : !available ? 'Datos no disponibles.' : 'Sin observaciones fuera de fuentes conocidas en esta selección.'}</p>
        )}
        {locations.map(([location, { geometry, properties: p }]) => {
          const level = severityLevel(p.severity)
          const [lng, lat] = geometry.coordinates
          const recent = isRecentObservation(p.timestamp, now)
          return (
            <button type="button" key={location} className="activity-row" onClick={() => onLocate(lat, lng)}>
              <span className={`dot ${recent ? 'recent-ring' : ''}`} style={{ backgroundColor: level.color }} />
              <span className="activity-place">
                <span className="sr-only">Ver en el mapa </span>
                <strong>{location}</strong>
                <small>Actividad {level.label.toLowerCase()}</small>
              </span>
              <time dateTime={new Date(p.timestamp * 1000).toISOString()}>
                {formatAge(p.timestamp, now)}
                <small>{formatDetectionTime(p.timestamp)}</small>
              </time>
              <Icon name="arrow" size={15} />
            </button>
          )
        })}
      </div>}
    </section>
  )
}
