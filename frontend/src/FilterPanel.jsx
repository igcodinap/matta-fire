import React, { useEffect, useId, useRef } from 'react'
import { DEFAULT_FILTERS, countActiveFilters, validateFRPRange } from './fireUtils'
import Icon from './icons'

function FilterPanel({ filters, setFilters, regions, resultCount, onClose }) {
  const filterError = validateFRPRange(filters)
  const hasActiveFilters = countActiveFilters(filters) > 0
  const panel = useRef(null)
  const id = useId()

  // Move focus into the panel so keyboard users land on what they opened
  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])

  const handleChange = (key, value) => {
    setFilters(prev => ({ ...prev, [key]: value }))
  }

  const resetFilters = () => setFilters({ ...DEFAULT_FILTERS })

  // Handle empty regions gracefully
  const regionEntries = regions && typeof regions === 'object'
    ? Object.entries(regions).sort((a, b) => a[1].localeCompare(b[1]))
    : []

  return (
    <section ref={panel} tabIndex={-1} className="tool-panel filter-panel" aria-labelledby={`${id}-title`}>
      <header className="tool-panel-header">
        <h2 id={`${id}-title`}>
          Filtros {hasActiveFilters && <span className="filter-badge">Activos</span>}
        </h2>
        {onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar filtros">
            <Icon name="x" size={18} />
          </button>
        )}
      </header>

      <div className="tool-panel-body">
        <div className="switch-list">
          <label className="switch-row">
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={filters.chileOnly}
              onChange={(e) => handleChange('chileOnly', e.target.checked)}
            />
            <span>Solo Chile</span>
          </label>

          {/* Known heat sources (industry, volcanoes): shown in grey by default */}
          <div>
            <label className="switch-row">
              <input
                type="checkbox"
                role="switch"
                className="switch"
                checked={filters.showKnownSources !== false}
                onChange={(e) => handleChange('showKnownSources', e.target.checked)}
                aria-describedby={`${id}-known-hint`}
              />
              <span>Mostrar fuentes de calor conocidas</span>
            </label>
            <span id={`${id}-known-hint`} className="filter-hint">
              Industria, volcanes y desierto. Se ven como un rombo gris y no son incendios forestales.
            </span>
          </div>
        </div>

        <div className="filter-grid">
          <label className="field">
            <span className="field-label">Satélite</span>
            <select value={filters.source} onChange={(e) => handleChange('source', e.target.value)}>
              <option value="all">Todos</option>
              <option value="NOAA-20">VIIRS NOAA-20</option>
              <option value="Suomi">VIIRS Suomi NPP</option>
              <option value="MODIS">MODIS</option>
            </select>
          </label>

          {/* Satellite confidence bands */}
          <label className="field">
            <span className="field-label">Confianza</span>
            <select value={filters.confidence} onChange={(e) => handleChange('confidence', e.target.value)}>
              <option value="all">Todas</option>
              <option value="high">Alta</option>
              <option value="nominal">Nominal</option>
              <option value="low">Baja</option>
            </select>
          </label>

          <label className="field">
            <span className="field-label">Intensidad</span>
            <select value={filters.intensity} onChange={(e) => handleChange('intensity', e.target.value)}>
              <option value="all">Todas</option>
              <option value="extreme">Extrema (FRP ≥ 100)</option>
              <option value="high">Alta (FRP 50-100)</option>
              <option value="medium">Media (FRP 20-50)</option>
              <option value="low">Baja (FRP &lt; 20)</option>
            </select>
          </label>

          <label className="field">
            <span className="field-label">Momento</span>
            <select value={filters.daynight} onChange={(e) => handleChange('daynight', e.target.value)}>
              <option value="all">Día y noche</option>
              <option value="D">Día</option>
              <option value="N">Noche</option>
            </select>
          </label>

          <label className="field field-wide">
            <span className="field-label">Región</span>
            <select value={filters.region} onChange={(e) => handleChange('region', e.target.value)}>
              <option value="all">Todas</option>
              {regionEntries.map(([code, name]) => (
                <option key={code} value={code}>{name}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">FRP mínimo (MW)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="5"
              value={filters.minFrp || ''}
              onChange={(e) => handleChange('minFrp', parseFloat(e.target.value) || 0)}
              placeholder="0"
            />
          </label>

          <label className="field">
            <span className="field-label">FRP máximo (MW)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="5"
              value={filters.maxFrp || ''}
              onChange={(e) => handleChange('maxFrp', parseFloat(e.target.value) || 0)}
              placeholder="Sin límite"
            />
          </label>
        </div>
        <p className="field-hint">FRP es la potencia del calor que mide el satélite, en megavatios.</p>

        {filterError && <p role="alert" className="field-error">{filterError}</p>}
      </div>

      <footer className="tool-panel-footer">
        {resultCount !== undefined && (
          <span className="filter-result" aria-live="polite">
            <strong>{resultCount}</strong> {resultCount === 1 ? 'detección' : 'detecciones'}
          </span>
        )}
        <button type="button" className="btn btn-ghost" onClick={resetFilters} disabled={!hasActiveFilters}>
          Limpiar filtros
        </button>
        {onClose && <button type="button" className="btn btn-primary" onClick={onClose}>Listo</button>}
      </footer>
    </section>
  )
}

export default FilterPanel
