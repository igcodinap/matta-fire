import React from 'react'
import { formatAge, formatDetectionTime, knownSourceInfo, KNOWN_SOURCES_RESEARCH_URL } from './fireUtils'

// Popup for a known heat source: what it is, how we know, and what to do anyway
const KnownSourcePopupContent = ({ props }) => {
  const info = knownSourceInfo(props.known_source)
  const ageLabel = formatAge(props.timestamp)
  const days = Number(props.known_source_days) || 0
  const since = props.known_source_first_year
  const until = props.known_source_last_year

  return (
    <div className="fire-popup known-source-popup">
      <h3>
        <span aria-hidden="true">{info.icon}</span> {info.label}
        <span className="severity-badge known">Fuente conocida</span>
      </h3>
      {props.known_source_name && <p className="known-source-name">{props.known_source_name}</p>}
      <p className="fire-description">
        {info.explanation} Probablemente <strong>no es un incendio forestal</strong>.
      </p>
      {days > 0 && (
        <p>
          Los satélites vieron calor en esta cuadrícula de ~1 km en al menos <strong>{days.toLocaleString('es-CL')} días</strong>
          {since && until ? (since === until ? ` en ${since}` : ` entre ${since} y ${until}`) : ''}.
        </p>
      )}
      <p>
        Por eso se muestra en gris: no cuenta como incendio ni activa las alertas de sus lugares guardados.
      </p>
      <p><strong>Ubicación:</strong> {props.region_name || props.region || 'Chile'}</p>
      <p>
        <strong>Detectado:</strong> {formatDetectionTime(props.timestamp)}
        {ageLabel && <span className="fire-age"> · {ageLabel}</span>}
      </p>
      <div className="fire-emergency-tip">
        Si ve humo o fuego cerca, llame igual al <strong>132</strong> (Bomberos) o al <strong>130</strong> (CONAF): un incendio real puede empezar al lado.
      </div>
      <a className="known-source-link" href={KNOWN_SOURCES_RESEARCH_URL} target="_blank" rel="noopener noreferrer">
        ¿Cómo lo sabemos? Ver el análisis →
      </a>
    </div>
  )
}

export default KnownSourcePopupContent
