import { usePanelContext } from '../context/PanelContext';
import { usePanelResizeDrag } from '../hooks/usePanelResizeDrag';
import { usePanelResizeKeyboard } from '../hooks/usePanelResizeKeyboard';
import { panelAxis, type PanelAxis, type PanelSide } from '../geometry';

/**
 * Where the handle sits: the panel's inner edge, i.e. the one facing away from
 * whatever it is anchored to.
 */
const EDGE_CLASS: Record<PanelSide, string> = {
  left: 'right-0',
  right: 'left-0',
  top: 'bottom-0',
  bottom: 'top-0',
};

/**
 * The handle spans the edge it sits on and is thin across it. Written as whole
 * literal class names so Tailwind can see every one of them.
 */
const AXIS_CLASS: Record<PanelAxis, { hit: string; line: string }> = {
  x: { hit: 'top-0 h-full w-1.5 cursor-col-resize', line: 'top-0 h-full w-px' },
  y: { hit: 'left-0 w-full h-1.5 cursor-row-resize', line: 'left-0 w-full h-px' },
};

/**
 * Drag handle on the panel's inner edge — the right edge when the panel sits on
 * the left, the bottom edge when it sits on top, and so on. Thin hit-area with
 * a subtle highlight line that brightens on hover / active. Positioned
 * absolutely against its owning docked, floating, or split panel surface.
 */
export function PanelResizeHandle() {
  const { state, meta } = usePanelContext();
  const bindings = usePanelResizeDrag();
  const onKeyDown = usePanelResizeKeyboard();

  if (state.collapsed) return null;

  const axis = panelAxis(state.side);
  const edge = EDGE_CLASS[state.side];
  const { hit, line } = AXIS_CLASS[axis];

  return (
    <div
      role='separator'
      // The orientation of the LINE, not of the drag: a panel resized along x
      // is separated by a vertical rule.
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label='Resize panel'
      aria-valuemin={meta.minSize}
      aria-valuemax={meta.maxSize}
      aria-valuenow={state.size}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`group absolute ${edge} ${hit} z-50 touch-none`}
      {...bindings}
    >
      <div
        className={`absolute ${edge} ${line} bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary`}
      />
    </div>
  );
}
