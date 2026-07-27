import { useCallback, useRef, type PointerEvent } from 'react'
import { usePanelContext } from '../context/PanelContext'

interface DragState {
  startX: number
  startWidth: number
}

interface PanelResizeDragBindings {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void
  onPointerMove: (e: PointerEvent<HTMLElement>) => void
  onPointerUp: (e: PointerEvent<HTMLElement>) => void
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void
}

/**
 * Pointer-drag logic for a panel resize handle. Tracks the horizontal delta
 * from pointerdown and feeds it to `actions.resize`, with the sign chosen by
 * the panel's side (a left-side panel grows when dragged right, a right-side one grows
 * when dragged left). Clamping lives in the provider's resize action.
 *
 * The handlers are rebound on every render, so they always close over the
 * latest `state` — no refs needed. The in-flight drag origin (start x +
 * width) is the one piece of mutable, non-render state, held in `dragRef`.
 */
export function usePanelResizeDrag(): PanelResizeDragBindings {
  const { state, actions } = usePanelContext()
  const dragRef = useRef<DragState | null>(null)

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      e.preventDefault()
      dragRef.current = { startX: e.clientX, startWidth: state.width }
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // setPointerCapture is a no-op / unimplemented in some environments.
      }
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
    },
    [state.width],
  )

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag) return
      const delta = e.clientX - drag.startX
      const signed = state.side === 'left' ? delta : -delta
      actions.resize(drag.startWidth + signed)
    },
    [state.side, actions],
  )

  const endDrag = useCallback((e: PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore — capture was never established.
    }
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  }
}
