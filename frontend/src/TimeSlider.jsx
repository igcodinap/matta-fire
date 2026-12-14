import { observationRange } from './fireUtils'
import React, { useState, useEffect, useId, useMemo, useRef } from 'react'
import Icon from './icons'

const formatTime = (timestamp) => {
  if (!timestamp) return '--:--'
  return new Date(timestamp * 1000).toLocaleString('es-CL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
}

function TimeSlider({ fires, onTimeRangeChange, now = Date.now(), isMobile }) {
  const [expanded, setExpanded] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(100) // percentage
  const [windowSize, setWindowSize] = useState('all') // 'all', '24h', '12h', '6h', '1h'
  const intervalRef = useRef(null)
  const windowId = useId()

  // Calculate time bounds from data
  const timeBounds = useMemo(() => {
    if (!fires?.features?.length) return { min: 0, max: Date.now() / 1000 }

    const timestamps = fires.features
      .map(f => f.properties.timestamp)
      .filter(t => t > 0)

    if (timestamps.length === 0) return { min: 0, max: Date.now() / 1000 }

    return {
      min: Math.min(...timestamps),
      max: Math.max(...timestamps)
    }
  }, [fires])

  useEffect(() => {
    onTimeRangeChange(observationRange(timeBounds, currentTime, windowSize, Math.floor(now / 1000)))
  }, [currentTime, windowSize, timeBounds, onTimeRangeChange, now])

  // Animation
  useEffect(() => {
    if (isPlaying) {
      intervalRef.current = setInterval(() => {
        setCurrentTime(prev => {
          if (prev >= 100) {
            setIsPlaying(false)
            return 100
          }
          return prev + 1
        })
      }, 200)
    } else if (intervalRef.current) {
      clearInterval(intervalRef.current)
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [isPlaying])

  const handlePlayPause = () => {
    if (currentTime >= 100) setCurrentTime(0)
    setIsPlaying(!isPlaying)
  }

  const handleReset = () => {
    setIsPlaying(false)
    setCurrentTime(100)
    setWindowSize('all')
  }

  const range = timeBounds.max - timeBounds.min
  const currentEndTime = timeBounds.min + (range * currentTime) / 100
  const atNow = currentTime >= 100
  const nowSeconds = Math.floor(now / 1000)
  const showTimeline = !isMobile || expanded || !atNow || isPlaying

  return (
    <div className={`time-slider ${atNow ? '' : 'is-replay'}`}>
      {isMobile && (
        <button type="button" className="timeline-toggle" aria-expanded={showTimeline}
          onClick={() => {
            setExpanded(!showTimeline)
            setCurrentTime(100)
            setIsPlaying(false)
          }}>
          <Icon name="clock" />
          {atNow ? 'Evolución' : 'Volver a ahora'}
          <Icon name="chevron" size={14} className="chevron" />
        </button>
      )}
      {showTimeline && <div className="time-controls">
        <button
          type="button"
          className={`round-btn play-btn ${isPlaying ? 'playing' : ''}`}
          onClick={handlePlayPause}
          aria-label={isPlaying ? 'Pausar' : 'Ver la evolución en el tiempo'}
          title={isPlaying ? 'Pausar' : 'Ver la evolución en el tiempo'}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} />
        </button>
        <button
          type="button"
          className="round-btn"
          onClick={handleReset}
          aria-label="Volver a ahora y mostrar todo"
          title="Mostrar todo"
        >
          <Icon name="reset" />
        </button>
      </div>}

      {showTimeline && <div className="slider-container">
        <div className="time-labels">
          <span>{formatTime(timeBounds.min)}</span>
          <span className="current-time" aria-live="polite">
            {/* Hide the center label at the extremes — it duplicates an end label */}
            {(isMobile && !atNow) || (currentTime > 2 && currentTime < 98) ? formatTime(currentEndTime) : ''}
          </span>
          <span className={atNow ? 'time-now' : ''}>{atNow ? `Ahora · ${formatTime(nowSeconds)}` : formatTime(timeBounds.max)}</span>
        </div>

        <input
          type="range"
          min="0"
          max="100"
          value={currentTime}
          onChange={(e) => setCurrentTime(parseFloat(e.target.value))}
          className="time-range"
          style={{ '--progress': `${currentTime}%` }}
          aria-label="Rango de tiempo de detecciones"
          aria-valuetext={atNow ? 'Ahora' : formatTime(currentEndTime)}
        />

        <div className="timeline-notice">
          {atNow
            ? 'Ventanas recientes respecto de la hora actual.'
            : <><Icon name="clock" size={12} /> Reproducción de detecciones; clima e indicadores no reconstruidos.</>}
        </div>
      </div>}

      <div className="window-control">
        <label htmlFor={windowId}>Mostrar</label>
        <select
          id={windowId}
          value={windowSize}
          onChange={(e) => { setWindowSize(e.target.value); setCurrentTime(100); setIsPlaying(false) }}
        >
          <option value="all">Todo (hasta 48 h)</option>
          <option value="24h">Últimas 24 horas</option>
          <option value="12h">Últimas 12 horas</option>
          <option value="6h">Últimas 6 horas</option>
          <option value="1h">Última hora</option>
        </select>
      </div>
    </div>
  )
}

export default TimeSlider
