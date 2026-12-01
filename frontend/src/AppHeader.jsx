import React from 'react'
import Icon from './icons'
import Menu from './Menu'

// Opens one of the map tools (filters, saved places, sources). One tool is open at a time.
function ToolButton({ tool, icon, label, openTool, onToggleTool, toolButtons, badge = 0, badgeLabel }) {
  const open = openTool === tool
  return (
    <button
      ref={element => { toolButtons.current[tool] = element }}
      type="button"
      className={`tool-btn ${open ? 'active' : ''}`}
      aria-expanded={open}
      onClick={() => onToggleTool(tool)}
    >
      <Icon name={icon} />
      <span className="tool-label">{label}</span>
      {badge > 0 && (
        <span className="tool-badge">
          <span aria-hidden="true">{badge}</span>
          <span className="sr-only"> ({badge} {badgeLabel})</span>
        </span>
      )}
    </button>
  )
}

function DownloadItems({ downloads, downloadError }) {
  if (!downloads) {
    return <p className="menu-note">{downloadError} Corrija los filtros para descargar.</p>
  }
  return (
    <>
      <p className="menu-note">Las detecciones del mapa, con los filtros y la ventana de tiempo actuales.</p>
      <a className="menu-item" href={downloads.csv} download>
        <Icon name="download" />
        <span>CSV <small>hoja de cálculo</small></span>
      </a>
      <a className="menu-item" href={downloads.geojson} download>
        <Icon name="download" />
        <span>GeoJSON <small>mapas y SIG</small></span>
      </a>
    </>
  )
}

function AppHeader({
  isMobile,
  theme,
  onToggleTheme,
  wsConnected,
  isStale,
  statusLine,
  openTool,
  onToggleTool,
  toolButtons,
  activeFilterCount,
  placesCount,
  downloads,
  downloadError
}) {
  const themeLabel = theme === 'dark' ? 'Usar tema claro' : 'Usar tema oscuro'
  const tools = { openTool, onToggleTool, toolButtons }

  return (
    <header className="header">
      <div className="header-main">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><Icon name="flame" size={18} /></span>
          <div className="brand-text">
            <div className="brand-row">
              <h1>Monitor de Incendios<span className="brand-country"> · Chile</span></h1>
              <span className={`status-badge ${wsConnected ? 'connected' : 'disconnected'}`}>
                <span className="status-dot" aria-hidden="true" />
                {wsConnected ? 'Conectado' : <>Sin conexión en vivo<span className="badge-detail"> · consulta HTTP</span></>}
              </span>
            </div>
            <p className={`status-text ${isStale ? 'stale' : ''}`} aria-live="polite">{statusLine}</p>
          </div>
        </div>
        {isMobile && (
          <a className="header-call" href="tel:132" aria-label="Llamar a Bomberos, 132">
            <Icon name="phone" />
            <span>132</span>
          </a>
        )}
      </div>

      <nav className="toolbar" aria-label="Herramientas del mapa">
        <ToolButton {...tools} tool="filters" icon="filter" label="Filtros" badge={activeFilterCount} badgeLabel={activeFilterCount === 1 ? 'activo' : 'activos'} />
        <ToolButton {...tools} tool="places" icon="pin" label="Lugares" badge={placesCount} badgeLabel={placesCount === 1 ? 'guardado' : 'guardados'} />
        <ToolButton {...tools} tool="sources" icon="info" label="Fuentes" />
        {isMobile ? (
          <Menu buttonContent={<><Icon name="more" /><span className="tool-label">Más</span></>}>
            <DownloadItems downloads={downloads} downloadError={downloadError} />
            <div className="menu-divider" role="separator" />
            <a className="menu-item" href="/research/">
              <Icon name="book" />
              <span>Investigación</span>
            </a>
            <button type="button" className="menu-item" onClick={onToggleTheme}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
              <span>{themeLabel}</span>
            </button>
          </Menu>
        ) : (
          <>
            <Menu
              buttonContent={<><Icon name="download" /><span className="tool-label">Descargar</span><Icon name="chevron" size={14} className="chevron" /></>}
            >
              <DownloadItems downloads={downloads} downloadError={downloadError} />
            </Menu>
            <span className="toolbar-divider" aria-hidden="true" />
            <a className="tool-btn" href="/research/" title="Análisis de datos detrás del monitor">
              <Icon name="book" />
              <span className="tool-label">Investigación</span>
            </a>
            <button type="button" className="tool-btn icon-only" onClick={onToggleTheme} aria-label={themeLabel} title={themeLabel}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </>
        )}
      </nav>
    </header>
  )
}

export default AppHeader
