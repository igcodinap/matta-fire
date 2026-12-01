import React, { useEffect, useId, useRef, useState } from 'react'

// Close a popover on a click outside it or on Escape. Escape is handled in the
// capture phase and marked as handled, so the app does not also close a panel.
export function useDismiss(rootRef, open, onDismiss, returnFocusRef) {
  useEffect(() => {
    if (!open) return
    const onPointer = event => {
      if (!rootRef.current?.contains(event.target)) onDismiss()
    }
    const onKey = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onDismiss()
      returnFocusRef?.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [rootRef, open, onDismiss, returnFocusRef])
}

// A button that opens a short list of links or actions; choosing one closes it.
export default function Menu({ buttonContent, buttonLabel, buttonClassName = 'tool-btn', children }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const button = useRef(null)
  const id = useId()
  const close = React.useCallback(() => setOpen(false), [])
  useDismiss(root, open, close, button)

  return (
    <div className="menu" ref={root}>
      <button
        ref={button}
        type="button"
        className={`${buttonClassName} ${open ? 'active' : ''}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={buttonLabel}
        onClick={() => setOpen(value => !value)}
      >
        {buttonContent}
      </button>
      {open && (
        <div
          id={id}
          className="menu-popover"
          onClick={event => { if (event.target.closest('a, button')) setOpen(false) }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
