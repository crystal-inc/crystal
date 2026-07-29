import { usePanelContext } from '../context/PanelContext';
import { usePanelResizeDrag } from '../hooks/usePanelResizeDrag';
import { usePanelResizeKeyboard } from '../hooks/usePanelResizeKeyboard';

/**
 * Drag handle on the panel's inner edge (the right edge when the panel sits on
 * the left, and vice versa). Thin hit-area with a subtle highlight line that
 * brightens on hover / active. Positioned absolutely against its owning
 * docked or floating panel surface.
 */
export function PanelResizeHandle() {
  const { state, meta } = usePanelContext();
  const bindings = usePanelResizeDrag();
  const onKeyDown = usePanelResizeKeyboard();

  if (state.collapsed) return null;

  const isLeft = state.side === 'left';
  const edge = isLeft ? 'right-0' : 'left-0';

  return (
    <div
      role='separator'
      aria-orientation='vertical'
      aria-label='Resize panel'
      aria-valuemin={meta.minWidth}
      aria-valuemax={meta.maxWidth}
      aria-valuenow={state.width}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`group absolute top-0 ${edge} h-full w-1.5 z-50 cursor-col-resize touch-none`}
      {...bindings}
    >
      <div
        className={`absolute top-0 ${edge} h-full w-px bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary`}
      />
    </div>
  );
}
