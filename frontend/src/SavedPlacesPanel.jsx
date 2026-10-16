import React, { useState, useEffect, useCallback } from 'react'
import { validatePlace } from './useSavedPlaces'

function SavedPlacesPanel({ places, setPlaces, draftCoords, pickingPlace, onStartPlacePick }) {
  const [showAdd, setShowAdd] = useState(false)
  const [newPlace, setNewPlace] = useState({
    name: '',
    lat: '',
    lng: '',
    radiusKm: 10,
    notify: true
  })

  // Fill coordinates picked on the map
  useEffect(() => {
    if (draftCoords) {
      setNewPlace(prev => ({ ...prev, lat: draftCoords.lat, lng: draftCoords.lng }))
      setShowAdd(true)
    }
  }, [draftCoords])
  const [geolocationError, setGeolocationError] = useState(null)
  const [notificationMessage, setNotificationMessage] = useState(null)
  const [validationError, setValidationError] = useState(null)
  // Request browser notification permission when user tries to add a notify-enabled place
  const requestNotificationPermission = useCallback(async () => {
    if (!('Notification' in window)) {
      setNotificationMessage('Este navegador no soporta notificaciones')
      return 'unsupported'
    }
    if (Notification.permission === 'granted') {
      setNotificationMessage(null)
      return 'granted'
    }
    if (Notification.permission === 'denied') {
      setNotificationMessage('Permiso de notificaciones rechazado')
      return 'denied'
    }
    const permission = await Notification.requestPermission()
    if (permission === 'granted') {
      setNotificationMessage(null)
    } else if (permission === 'denied') {
      setNotificationMessage('Permiso de notificaciones rechazado')
    } else {
      setNotificationMessage('Permiso de notificaciones pendiente')
    }
    return permission
  }, [])

  // Use current location
  const useCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGeolocationError('Geolocation no soportada')
      return
    }

    setGeolocationError(null)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setNewPlace(prev => ({
          ...prev,
          lat: position.coords.latitude.toFixed(5),
          lng: position.coords.longitude.toFixed(5)
        }))
      },
      (error) => {
        let message = 'Error de geolocalizacion'
        switch (error.code) {
          case error.PERMISSION_DENIED:
            message = 'Permiso rechazado'
            break
          case error.POSITION_UNAVAILABLE:
            message = 'Ubicacion no disponible'
            break
          case error.TIMEOUT:
            message = 'Tiempo agotado'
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
    setNewPlace({ name: '', lat: '', lng: '', radiusKm: 10, notify: true })
    setShowAdd(false)

    if (place.notify) {
      requestNotificationPermission()
    }
  }, [newPlace, setPlaces, requestNotificationPermission])

  const removePlace = useCallback((id) => {
    setPlaces(prev => prev.filter(p => p.id !== id))
  }, [setPlaces])

  const toggleNotify = useCallback((id) => {
    const currentPlace = places.find(p => p.id === id)
    const shouldRequestPermission = currentPlace ? !currentPlace.notify : false
    setPlaces(prev => prev.map(p => {
      if (p.id === id) {
        return { ...p, notify: !p.notify }
      }
      return p
    }))
    if (shouldRequestPermission) {
      requestNotificationPermission()
    }
  }, [places, setPlaces, requestNotificationPermission])

  if (pickingPlace) {
    return (
      <div className="saved-places-panel picking">
        <div className="saved-places-header">
          <h3>Elegir ubicacion</h3>
        </div>
        <p className="picking-hint">Haz clic en el mapa para fijar la ubicacion del lugar.</p>
      </div>
    )
  }

  return (
    <div className="saved-places-panel">
      <div className="saved-places-header">
        <h3>Lugares guardados</h3>
        <button className="add-btn" onClick={() => setShowAdd(!showAdd)} aria-label={showAdd ? 'Cerrar formulario' : 'Agregar lugar'}>
          {showAdd ? '✕' : '+'}
        </button>
      </div>

      {notificationMessage && (
        <p className="notification-status">{notificationMessage}</p>
      )}

      {showAdd && (
        <div className="saved-places-form">
          <div className="filter-group">
            <label>Nombre</label>
            <input
              type="text"
              value={newPlace.name}
              onChange={(e) => setNewPlace(prev => ({ ...prev, name: e.target.value }))}
              placeholder="Mi casa, parcela, etc."
            />
          </div>
          <button className="use-location-btn" onClick={onStartPlacePick}>
            📍 Elegir en el mapa
          </button>
          <div className="filter-group">
            <label>Latitud</label>
            <input
              type="text"
              value={newPlace.lat}
              onChange={(e) => setNewPlace(prev => ({ ...prev, lat: e.target.value }))}
              placeholder="-33.44"
            />
          </div>
          <div className="filter-group">
            <label>Longitud</label>
            <input
              type="text"
              value={newPlace.lng}
              onChange={(e) => setNewPlace(prev => ({ ...prev, lng: e.target.value }))}
              placeholder="-70.65"
            />
          </div>
          <div className="filter-group">
            <label>Radio (km)</label>
            <input
              type="number"
              min="1"
              max="100"
              value={newPlace.radiusKm}
              onChange={(e) => setNewPlace(prev => ({ ...prev, radiusKm: e.target.value }))}
            />
          </div>
          <div className="filter-group checkbox">
            <label>
              <input
                type="checkbox"
                checked={newPlace.notify}
                onChange={(e) => setNewPlace(prev => ({ ...prev, notify: e.target.checked }))}
              />
              Notificar
            </label>
          </div>
          <button className="use-location-btn" onClick={useCurrentLocation}>
            Usar mi ubicacion
          </button>
          {geolocationError && (
            <p className="geolocation-error">{geolocationError}</p>
          )}
          <p className="notification-status">Las alertas funcionan mientras esta aplicación esté abierta, incluso con este panel cerrado.</p>
          {validationError && <p role="alert" className="geolocation-error">{validationError}</p>}
          <button className="save-btn" onClick={addPlace}>
            Guardar
          </button>
        </div>
      )}

      {places.length === 0 && !showAdd && (
        <p className="no-places">Agrega lugares para recibir alertas</p>
      )}

      <ul className="saved-places-list">
        {places.map(place => (
          <li key={place.id} className="saved-place-item">
            <div className="place-info">
              <strong>{place.name}</strong>
              <span>Radio: {place.radiusKm} km</span>
            </div>
            <div className="place-actions">
              <button
                className={`notify-btn ${place.notify ? 'active' : ''}`}
                onClick={() => toggleNotify(place.id)}
                title={place.notify ? 'Notificaciones activadas' : 'Notificaciones desactivadas'}
              >
                {place.notify ? '🔔' : '🔕'}
              </button>
              <button
                className="remove-btn"
                onClick={() => removePlace(place.id)}
                title="Eliminar"
              >
                ×
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default SavedPlacesPanel
