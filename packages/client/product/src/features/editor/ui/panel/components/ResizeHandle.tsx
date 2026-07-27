import { usePanelContext } from '../context/PanelContext'
import { usePanelResizeDrag } from '../hooks/usePanelResizeDrag'

/**
 * Drag handle on the panel's inner edge (the right edge when the panel sits on
 * the left, and vice versa). Thin hit-area with a subtle highlight line that
 * brightens on hover / active. Positioned absolutely against the fixed
 * `Panel.Root` aside.
 */
export function PanelResizeHandle() {
  const { state } = usePanelContext()
  const bindings = usePanelResizeDrag()

  if (state.collapsed) return null

  const isLeft = state.side === 'left'
  const edge = isLeft ? 'right-0' : 'left-0'

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel"
      className={`group absolute top-0 ${edge} h-full w-1.5 z-50 cursor-col-resize touch-none`}
      {...bindings}
    >
      <div
        className={`absolute top-0 ${edge} h-full w-px bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary`}
      />
    </div>
  )
}
