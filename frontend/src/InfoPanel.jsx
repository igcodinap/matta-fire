import { useEffect, useRef, useState } from 'react'
import { KNOWN_SOURCES_RESEARCH_URL } from './fireUtils'
import Icon from './icons'

function InfoPanel({ collapsed: controlledCollapsed, onToggle, knownExplainRequest = 0 }) {
  const [internalCollapsed, setInternalCollapsed] = useState(false)
  const collapsed = controlledCollapsed ?? internalCollapsed
  const knownSection = useRef(null)

  // The map legend asks to explain the grey points: bring that section into view
  useEffect(() => {
    if (knownExplainRequest > 0 && !collapsed) {
      knownSection.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      knownSection.current?.focus?.({ preventScroll: true })
    }
  }, [knownExplainRequest, collapsed])

  const handleToggle = () => {
    if (onToggle) {
      onToggle()
      return
    }
    setInternalCollapsed(prev => !prev)
  }

  return (
    <div className={`info-panel ${collapsed ? 'collapsed' : ''}`}>
      <h3 className="panel-heading">
        <button
          type="button"
          className="panel-header-button"
          onClick={handleToggle}
          aria-expanded={!collapsed}
        >
          <span className="panel-icon panel-icon-info" aria-hidden="true"><Icon name="phone" size={17} /></span>
          <span className="panel-heading-text">
            <span className="panel-title">Información y emergencias</span>
            <span className="panel-subtitle">Teléfonos y pasos inmediatos</span>
          </span>
          <span className="panel-header-side">
            <span className="panel-header-meta">132</span>
            <Icon name="chevron" className="chevron" />
          </span>
        </button>
      </h3>

      {!collapsed && (
      <div className="info-content">
        {/* Emergency Numbers — most important, always first */}
        <section className="info-section emergency-section">
          <h4>Números de emergencia</h4>
          <div className="emergency-numbers">
            <a href="tel:132" className="emergency-item bomberos">
              <span className="emergency-number">132</span>
              <span className="emergency-label">Bomberos</span>
            </a>
            <a href="tel:131" className="emergency-item ambulancia">
              <span className="emergency-number">131</span>
              <span className="emergency-label">Ambulancia</span>
            </a>
            <a href="tel:133" className="emergency-item carabineros">
              <span className="emergency-number">133</span>
              <span className="emergency-label">Carabineros</span>
            </a>
            <a href="tel:130" className="emergency-item conaf">
              <span className="emergency-number">130</span>
              <span className="emergency-label">CONAF incendios</span>
            </a>
          </div>
        </section>

        {/* What to do */}
        <section className="info-section">
          <h4>Si ve humo o fuego</h4>
          <ol className="action-list">
            <li>Llame inmediatamente al <strong>132</strong> (Bomberos) o al <strong>130</strong> (CONAF).</li>
            <li>Aléjese en dirección contraria al viento.</li>
            <li>No intente apagar el fuego usted mismo.</li>
            <li>Avise a sus vecinos.</li>
            <li>Si está en su casa, cierre puertas y ventanas.</li>
          </ol>
        </section>

        {/* Not every point is a fire: known heat sources (research: /research/eda-inicial/) */}
        <section className="info-section known-sources-section" id="fuentes-conocidas" ref={knownSection} tabIndex={-1}>
          <h4>¿Todos los puntos del mapa son incendios?</h4>
          <p>
            No. Los satélites detectan <strong>calor</strong>, no fuego. Entre 2000 y 2024, al menos
            <strong> 1 de cada 4</strong> detecciones sobre Chile no vino de un incendio forestal, sino de:
          </p>
          <ul className="known-source-list">
            <li><span aria-hidden="true">🏭</span> <strong>Industria:</strong> fundiciones de cobre, plantas y refinerías. Seis fundiciones suman el 70% de las detecciones industriales.</li>
            <li><span aria-hidden="true">🌋</span> <strong>Volcanes</strong> activos, como el Villarrica o el Nevados de Chillán.</li>
            <li><span aria-hidden="true">🏜️</span> <strong>Desierto:</strong> lugares sin vegetación que pueda quemarse; probablemente faenas mineras.</li>
            <li><span aria-hidden="true">📍</span> <strong>Puntos repetidos:</strong> calor en el mismo lugar 50 días o más. Un incendio no arde tanto tiempo en un mismo sitio.</li>
          </ul>
          <p>
            En el mapa se ven como un <span className="known-source-chip"><span className="map-legend-diamond" aria-hidden="true" /> rombo gris</span>.
            No cuentan como incendios ni activan las alertas de sus lugares guardados, pero <strong>no los ocultamos</strong>:
            un incendio real puede empezar al lado de una fábrica. Puede ocultarlos en Filtros.
          </p>
          <p>
            En otoño (abril y mayo) hay muchas más detecciones que incendios: probablemente muchas son quemas agrícolas y
            forestales. El satélite no puede distinguirlas de un incendio, y en otoño también hay incendios forestales, así que
            se muestran como cualquier otra detección.
          </p>
          <p className="info-note">Si ve humo o fuego, llame al 132 aunque el punto esté en gris.</p>
          <a href={KNOWN_SOURCES_RESEARCH_URL} className="info-link" target="_blank" rel="noopener noreferrer">
            Cómo lo sabemos: 24 años de datos satelitales analizados
            <Icon name="arrow" size={14} />
          </a>
        </section>

        {/* Prevention */}
        <section className="info-section">
          <h4>Prevención</h4>
          <ul>
            <li>No haga fogatas en zonas forestales.</li>
            <li>No tire colillas de cigarrillo en el campo.</li>
            <li>No queme basura ni rastrojos sin autorización de CONAF.</li>
            <li>En época de calor, evite usar herramientas que generen chispas.</li>
          </ul>
        </section>

        {/* About this app */}
        <section className="info-section">
          <h4>Sobre este monitor</h4>
          <p>
            Los focos de calor los detectan satélites de la NASA (FIRMS) y el monitor los consulta
            automáticamente cada minuto. Los datos meteorológicos vienen de Open-Meteo: el
            reanálisis ERA5 y datos horarios recientes.
          </p>
          <p className="info-note">
            Este monitor es informativo. Ante una emergencia real,
            siempre contacte a Bomberos (132) o CONAF (130).
          </p>
        </section>

        {/* Resources */}
        <section className="info-section">
          <h4>Recursos</h4>
          <a href="https://www.conaf.cl/" target="_blank" rel="noopener noreferrer" className="info-link">
            CONAF · Corporación Nacional Forestal
            <Icon name="external" size={14} />
          </a>
          <a href="https://www.senapred.cl/" target="_blank" rel="noopener noreferrer" className="info-link">
            SENAPRED · Servicio Nacional de Prevención y Respuesta ante Desastres
            <Icon name="external" size={14} />
          </a>
          <a href="https://www.chileatiende.gob.cl/fichas/742-aviso-de-quema-controlada" target="_blank" rel="noopener noreferrer" className="info-link">
            Aviso de quema controlada (ChileAtiende)
            <Icon name="external" size={14} />
          </a>
        </section>
      </div>
      )}
    </div>
  )
}
export default InfoPanel
