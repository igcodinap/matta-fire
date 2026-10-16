import { useCallback, useEffect, useRef, useState } from 'react'

export function useFireFeed(onAlert) {
  const [fires, setFires] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [connected, setConnected] = useState(false)
  const retry = useRef(() => {})
  useEffect(() => {
    let stopped = false, socket, reconnectTimer, pollTimer, request, attempt = 0, lastLiveUpdate = 0, liveVersion = 0
    const accept = data => {
      if (!data || !Array.isArray(data.features)) throw new Error('Respuesta de datos inválida')
      if (!stopped) { setFires(data); setError(null); setLoading(false) }
    }
    const poll = async () => {
      if (stopped || request) return
      const requestVersion = liveVersion
      const controller = new AbortController()
      request = controller
      const timeout = setTimeout(() => controller.abort(), 15000)
      try {
        const response = await fetch('/api/fires?days=2', { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json()
        // A live message may have arrived while HTTP was in flight.
        if (requestVersion === liveVersion) accept(data)
      } catch (err) {
        if (!stopped && requestVersion === liveVersion) setError('No se pudo actualizar. Se reintentará automáticamente.')
      } finally {
        clearTimeout(timeout)
        request = null
        if (!stopped) setLoading(false)
      }
    }
    const connect = () => {
      if (stopped) return
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`)
      socket.onopen = () => { attempt = 0; if (!stopped) setConnected(true) }
      socket.onmessage = event => {
        try {
          const message = JSON.parse(event.data)
          if (message.type === 'update') { accept(message.payload); liveVersion++; lastLiveUpdate = Date.now() }
          if (message.type === 'alert') {
            onAlert(message.payload)
            if ('Notification' in window && Notification.permission === 'granted') {
              try { new Notification('Alerta de detección satelital', { body: message.payload.message, icon: '/fire-icon.png', tag: 'fire-alert' }) } catch { /* The in-app alert remains available. */ }
            }
          }
        } catch { if (!stopped) setError('Se recibió una actualización inválida. Reconectando.'); socket.close() }
      }
      socket.onclose = () => {
        if (stopped) return
        setConnected(false)
        poll()
        reconnectTimer = setTimeout(connect, Math.min(3000 * 2 ** attempt++, 30000))
      }
      socket.onerror = () => socket.close()
    }
    retry.current = poll
    connect()
    poll()
    pollTimer = setInterval(() => { if (socket?.readyState !== WebSocket.OPEN || Date.now() - lastLiveUpdate >= 90000) poll() }, 30000)
    return () => {
      stopped = true
      clearTimeout(reconnectTimer)
      clearInterval(pollTimer)
      request?.abort()
      if (socket) { socket.onclose = socket.onmessage = socket.onopen = socket.onerror = null; socket.close() }
    }
  }, [onAlert])
  return { fires, loading, error, wsConnected: connected, refresh: useCallback(() => retry.current(), []) }
}
