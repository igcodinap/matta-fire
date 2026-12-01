import React, { useState, useEffect, useCallback, useId, useRef } from 'react'
import { validatePlace } from './useSavedPlaces'
import Icon from './icons'

const EMPTY_PLACE = { name: '', lat: '', lng: '', radiusKm: 10, notify: true }

function SavedPlacesPanel({ places, setPlaces, draftCoords, pickingPlace, onStartPlacePick, onCancelPlacePick, onFocusPlace, onClose }) {
  const [showAdd, setShowAdd] = useState(false)
  const [newPlace, setNewPlace] = useState(EMPTY_PLACE)
  const [geolocationError, setGeolocationError] = useState(null)
  const [notificationMessage, setNotificationMessage] = useState(null)
  const [validationError, setValidationError] = useState(null)
  const [locating, setLocating] = useState(false)
  const panel = useRef(null)
  const id = useId()

  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])

  // Fill coordinates picked on the map
  useEffect(() => {
    if (draftCoords) {
      setNewPlace(prev => ({ ...prev, lat: draftCoords.lat, lng: draftCoords.lng }))
      setShowAdd(true)
    }
  }, [draftCoords])

  // Request browser notification permission when user tries to add a notify-enabled place
  const requestNotificationPermission = useCallback(async () => {
    if (!('Notification' in window)) {
      setNotificationMessage('Este navegador no permite notificaciones. Verá los avisos dentro de la página.')
      return 'unsupported'
    }
    if (Notification.permission === 'granted') {
      setNotificationMessage(null)
      return 'granted'
    }
    if (Notification.permission === 'denied') {
      setNotificationMessage('Las notificaciones del navegador están bloqueadas. Verá los avisos dentro de la página.')
      return 'denied'
    }
    const permission = await Notification.requestPermission()
    if (permission === 'granted') {
      setNotificationMessage(null)
    } else if (permission === 'denied') {
      setNotificationMessage('Las notificaciones del navegador están bloqueadas. Verá los avisos dentro de la página.')
    } else {
      setNotificationMessage('Permiso de notificaciones pendiente.')
    }
    return permission
  }, [])

  // Use current location
  const useCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGeolocationError('Este navegador no permite conocer su ubicación.')
      return
    }

    setGeolocationError(null)
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false)
        setNewPlace(prev => ({
          ...prev,
          lat: position.coords.latitude.toFixed(5),
          lng: position.coords.longitude.toFixed(5)
        }))
      },
      (error) => {
        setLocating(false)
        let message = 'No se pudo obtener su ubicación.'
        switch (error.code) {
          case error.PERMISSION_DENIED:
            message = 'No se dio permiso para usar su ubicación.'
            break
          case error.POSITION_UNAVAILABLE:
            message = 'Ubicación no disponible.'
            break
          case error.TIMEOUT:
            message = 'La ubicación tardó demasiado. Intente de nuevo.'
            break
        }
        setGeolocationError(message)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }, [])

  const addPlace = useCallback(() => {
    const validation = validatePlace(newPlace)
    setValidationError(validation)
    if (validation) return

    const place = {
      id: crypto.randomUUID(),
      name: newPlace.name.trim(),
      lat: Number(newPlace.lat),
      lng: Number(newPlace.lng),
      radiusKm: Number(newPlace.radiusKm),
      notify: newPlace.notify,
      createdAt: new Date().toISOString()
    }

    setPlaces(prev => [...prev, place])
    setNewPlace(EMPTY_PLACE)
    setShowAdd(false)

    if (place.notify) {
      requestNotificationPermission()
    }
  }, [newPlace, setPlaces, requestNotificationPermission])

  const cancelAdd = () => {
    setShowAdd(false)
    setValidationError(null)
    setGeolocationError(null)
  }

  const removePlace = useCallback((placeId) => {
    setPlaces(prev => prev.filter(p => p.id !== placeId))
  }, [setPlaces])

  const toggleNotify = useCallback((placeId) => {
    const currentPlace = places.find(p => p.id === placeId)
    const shouldRequestPermission = currentPlace ? !currentPlace.notify : false
    setPlaces(prev => prev.map(p => (p.id === placeId ? { ...p, notify: !p.notify } : p)))
    if (shouldRequestPermission) {
      requestNotificationPermission()
    }
  }, [places, setPlaces, requestNotificationPermission])

  if (pickingPlace) {
    return (
      <section className="tool-panel saved-places-panel is-picking" aria-label="Elegir ubicación">
        <div className="picking-hint" role="status">
          <span className="picking-icon" aria-hidden="true"><Icon name="pin" size={18} /></span>
          <p>Haga clic o toque el mapa para fijar la ubicación del lugar.</p>
          {onCancelPlacePick && (
            <button type="button" className="btn btn-ghost" onClick={onCancelPlacePick}>Cancelar</button>
          )}
        </div>
      </section>
    )
  }

  return (
    <section ref={panel} tabIndex={-1} className="tool-panel saved-places-panel" aria-labelledby={`${id}-title`}>
      <header className="tool-panel-header">
        <h2 id={`${id}-title`}>Lugares guardados</h2>
        <div className="tool-panel-actions">
          {!showAdd && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAdd(true)} aria-label="Agregar lugar">
              <Icon name="plus" size={14} /> Agregar
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar lugares guardados">
              <Icon name="x" size={18} />
            </button>
          )}
        </div>
      </header>

      <div className="tool-panel-body">
        {notificationMessage && <p className="field-note">{notificationMessage}</p>}

        {showAdd && (
          <div className="saved-places-form">
            <label className="field">
              <span className="field-label">Nombre</span>
              <input
                type="text"
                value={newPlace.name}
                onChange={(e) => setNewPlace(prev => ({ ...prev, name: e.target.value }))}
                placeholder="Mi casa, parcela, etc."
              />
            </label>

            <div className="field">
              <span className="field-label">Ubicación</span>
              <div className="button-row">
                {onStartPlacePick && (
                  <button type="button" className="btn btn-secondary" onClick={onStartPlacePick}>
                    <Icon name="pin" size={14} /> Elegir en el mapa
                  </button>
                )}
                <button type="button" className="btn btn-secondary" onClick={useCurrentLocation} disabled={locating}>
                  <Icon name="locate" size={14} /> {locating ? 'Buscando…' : 'Usar mi ubicación'}
                </button>
              </div>
            </div>

            <div className="field-pair">
              <label className="field">
                <span className="field-label">Latitud</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={newPlace.lat}
                  onChange={(e) => setNewPlace(prev => ({ ...prev, lat: e.target.value }))}
                  placeholder="-33.44"
                />
              </label>
              <label className="field">
                <span className="field-label">Longitud</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={newPlace.lng}
                  onChange={(e) => setNewPlace(prev => ({ ...prev, lng: e.target.value }))}
                  placeholder="-70.65"
                />
              </label>
            </div>
            {geolocationError && <p className="field-error">{geolocationError}</p>}

            <label className="field">
              <span className="field-label">Radio de alerta (km)</span>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="100"
                value={newPlace.radiusKm}
                onChange={(e) => setNewPlace(prev => ({ ...prev, radiusKm: e.target.value }))}
              />
            </label>

            <label className="switch-row">
              <input
                type="checkbox"
                role="switch"
                className="switch"
                checked={newPlace.notify}
                onChange={(e) => setNewPlace(prev => ({ ...prev, notify: e.target.checked }))}
              />
              <span>Avisar si hay detecciones cerca</span>
            </label>
            <p className="field-hint">Las alertas funcionan mientras esta aplicación esté abierta, incluso con este panel cerrado.</p>

            {validationError && <p role="alert" className="field-error">{validationError}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={cancelAdd}>Cancelar</button>
              <button type="button" className="btn btn-primary" onClick={addPlace}>Guardar</button>
            </div>
          </div>
        )}

        {places.length === 0 && !showAdd && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true"><Icon name="pin" size={20} /></span>
            <p><strong>Aún no hay lugares guardados.</strong></p>
            <p>Agregue su casa, parcela o trabajo para recibir un aviso cuando el satélite detecte calor cerca.</p>
          </div>
        )}

        {places.length > 0 && (
          <ul className="saved-places-list">
            {places.map(place => (
              <li key={place.id} className="saved-place-item">
                <button
                  type="button"
                  className="place-info"
                  onClick={() => onFocusPlace?.(place)}
                  disabled={!onFocusPlace}
                  title={onFocusPlace ? 'Ver en el mapa' : undefined}
                >
                  <strong>{place.name}</strong>
                  <span>Radio {place.radiusKm} km · {place.notify ? 'con avisos' : 'sin avisos'}</span>
                </button>
                <div className="place-actions">
                  <button
                    type="button"
                    className={`icon-btn ${place.notify ? 'is-on' : ''}`}
                    onClick={() => toggleNotify(place.id)}
                    aria-pressed={place.notify}
                    aria-label={`Avisos de ${place.name}`}
                    title={place.notify ? 'Avisos activados' : 'Avisos desactivados'}
                  >
                    <Icon name={place.notify ? 'bell' : 'bellOff'} size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={() => removePlace(place.id)}
                    aria-label={`Eliminar ${place.name}`}
                    title="Eliminar"
                  >
                    <Icon name="trash" size={17} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

export default SavedPlacesPanel
