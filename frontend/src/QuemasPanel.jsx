import { useState } from 'react'
import Icon from './icons'

function QuemasPanel({ collapsed: controlledCollapsed, onToggle }) {
  const [internalCollapsed, setInternalCollapsed] = useState(true)
  const collapsed = controlledCollapsed ?? internalCollapsed

  const handleToggle = () => {
    if (onToggle) {
      onToggle()
      return
    }
    setInternalCollapsed(prev => !prev)
  }

  return (
    <div className={`quemas-panel ${collapsed ? 'collapsed' : ''}`}>
      <h3 className="panel-heading">
        <button
          type="button"
          className="panel-header-button"
          onClick={handleToggle}
          aria-expanded={!collapsed}
        >
          <span className="panel-icon panel-icon-quemas" aria-hidden="true"><Icon name="wheat" size={17} /></span>
          <span className="panel-heading-text">
            <span className="panel-title">Quemas agrícolas</span>
            <span className="panel-subtitle">Calendario y restricciones de CONAF</span>
          </span>
          <span className="panel-header-side">
            <Icon name="chevron" className="chevron" />
          </span>
        </button>
      </h3>

      {!collapsed && (
        <div className="info-content">
          <section className="info-section">
            <h4>Estado oficial CONAF</h4>
            <p>
              Las quemas controladas dependen del calendario vigente por región o comuna
              y pueden cambiar por resolución de CONAF, condiciones meteorológicas,
              PPDA/PDA o Botón Rojo.
            </p>

            <dl className="info-table">
              <div className="info-table-row">
                <dt>CONAF</dt>
                <dd>Actualización continua. Revise el estado vigente antes de cualquier aviso.</dd>
              </div>
              <div className="info-table-row">
                <dt>Calendarios</dt>
                <dd>Pueden cambiar. No use esta aplicación como autorización.</dd>
              </div>
            </dl>
          </section>

          <section className="info-section">
            <h4>Importante</h4>
            <ul>
              <li>
                El aviso de quema controlada no autoriza quemar si existe restricción
                vigente para la región, comuna o predio.
              </li>
              <li>
                Revise el estado actualizado de CONAF el mismo día de la actividad.
              </li>
              <li>
                Todas las quemas requieren <strong>aviso previo a CONAF</strong> y deben
                cumplir las condiciones indicadas por la autoridad.
              </li>
              <li>
                Las quemas agrícolas son una de las principales causas de
                incendios forestales que escapan de control en Chile.
              </li>
            </ul>
          </section>

          <section className="info-section">
            <h4>Recursos</h4>
            <a
              href="https://www.conaf.cl/actualizacion-situacion-uso-del-fuego-en-regiones/"
              target="_blank"
              rel="noopener noreferrer"
              className="info-link"
            >
              Restricciones vigentes por región (CONAF)
              <Icon name="external" size={14} />
            </a>
            <a
              href="https://www.conaf.cl/incendios/prevencion-y-mitigacion/uso-del-fuego/"
              target="_blank"
              rel="noopener noreferrer"
              className="info-link"
            >
              Uso del fuego y calendarios oficiales (CONAF)
              <Icon name="external" size={14} />
            </a>
            <a
              href="https://www.chileatiende.gob.cl/fichas/742-aviso-de-quema-controlada"
              target="_blank"
              rel="noopener noreferrer"
              className="info-link"
            >
              Aviso de quema controlada (ChileAtiende)
              <Icon name="external" size={14} />
            </a>
          </section>
        </div>
      )}
    </div>
  )
}

export default QuemasPanel
