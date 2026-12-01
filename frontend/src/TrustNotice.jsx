import React, { useEffect, useId, useRef } from 'react'
import Icon from './icons'

const DEFAULT_SOURCE_NOTICE = 'Las detecciones de incendios activos de NASA FIRMS son observaciones satelitales y pueden estar retrasadas o incluir falsos positivos.'
const DEFAULT_OFFICIAL_NOTICE = 'Matta Fire es informativo y no reemplaza a CONAF, SENAPRED, Bomberos ni las instrucciones de las autoridades locales.'

const DATA_SOURCES = [
  { name: 'NASA FIRMS', detail: 'Detecciones de los satélites VIIRS y MODIS. Se consultan cada minuto; el satélite puede tardar horas en publicarlas.' },
  { name: 'Open-Meteo (ERA5)', detail: 'Clima para el índice FWI diario y viento regional de referencia.' },
  { name: 'ESA WorldCover 2020', detail: 'Cobertura del suelo de la capa de vegetación.' },
  { name: 'CONAF 1985–2024', detail: 'Estadísticas de incendios para interpretar el FWI y los horarios de riesgo.' }
]

function TrustNotice({ metadata, onClose }) {
  const sourceNotice = metadata?.source_notice || DEFAULT_SOURCE_NOTICE
  const officialNotice = metadata?.official_notice || DEFAULT_OFFICIAL_NOTICE
  const fetchedAt = metadata?.fetched_at ? new Date(metadata.fetched_at).toLocaleString('es-CL', { hourCycle: 'h23' }) : null
  const panel = useRef(null)
  const id = useId()

  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])

  return (
    <section ref={panel} tabIndex={-1} className="tool-panel trust-notice" aria-labelledby={`${id}-title`}>
      <header className="tool-panel-header">
        <h2 id={`${id}-title`}>Fuentes y avisos</h2>
        {onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar fuentes y avisos">
            <Icon name="x" size={18} />
          </button>
        )}
      </header>
      <div className="tool-panel-body">
        <div className="trust-notice-item">
          <strong>Nota de fuente</strong>
          <p>{sourceNotice}</p>
        </div>
        <div className="trust-notice-item">
          <strong>Nota oficial</strong>
          <p>{officialNotice}</p>
        </div>
        {fetchedAt && (
          <div className="trust-notice-item">
            <strong>Datos obtenidos</strong>
            <p>{fetchedAt}</p>
          </div>
        )}
        <div className="trust-notice-item">
          <strong>De dónde vienen los datos</strong>
          <ul className="source-list">
            {DATA_SOURCES.map(source => (
              <li key={source.name}><span>{source.name}</span> {source.detail}</li>
            ))}
          </ul>
        </div>
        <div className="trust-notice-links">
          <a href="https://www.conaf.cl/" target="_blank" rel="noopener noreferrer">CONAF <Icon name="external" size={12} /></a>
          <a href="https://www.senapred.cl/" target="_blank" rel="noopener noreferrer">SENAPRED <Icon name="external" size={12} /></a>
          <a href="tel:132" className="emergency-link"><Icon name="phone" size={12} /> Bomberos: 132</a>
        </div>
      </div>
    </section>
  )
}

export default TrustNotice
