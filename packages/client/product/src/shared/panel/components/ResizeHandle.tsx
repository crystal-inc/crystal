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
 * The handle's hit strip, in pixels — `h-1.5` / `w-1.5` below, stated as a
 * number for the callers that must reason about it.
 *
 * A panel cannot be resized SMALLER than this and stay usable: the handle is
 * positioned against the panel's inner edge, so a panel shorter than its own
 * handle pushes it outside, where a clipping ancestor can put it out of reach.
 * A minimum size is measured against this, never against zero.
 *
 * Keep it in step with the classes below — Tailwind needs them literal, so the
 * two cannot be derived from one another.
 */
export const PANEL_RESIZE_HANDLE_THICKNESS = 6;

/**
 * The handle spans the edge it sits on and is thin across it. Written as whole
 * literal class names so Tailwind can see every one of them.
 */
const AXIS_CLASS: Record<PanelAxis, { hit: string; line: string }> = {
  x: { hit: 'top-0 h-full w-1.5 cursor-col-resize', line: 'top-0 h-full' },
  y: { hit: 'left-0 w-full h-1.5 cursor-row-resize', line: 'left-0 w-full' },
};

/**
 * The rule's thickness, matching the section separator it stands in for —
 * half a CSS pixel, i.e. one device pixel on a 2× display. Set as a style
 * rather than a class because `w-px` / `h-px` would draw it twice as heavy.
 */
const LINE_THICKNESS = '0.5px';

/**
 * Where a CENTRED rule sits across the hit strip — half way, less half its own
 * thickness, so what is centred is the line rather than the box above it.
 */
const LINE_CENTER_OFFSET = 'calc(50% - 0.25px)';

/**
 * Where the rule is drawn WITHIN the handle's hit strip.
 *
 * `edge` is the division itself: the handle sits against the boundary it moves,
 * and the rule marks that boundary. Right for every panel edge and for a split
 * between two regions of one surface.
 *
 * `center` is for a handle placed in a GAP between two separate surfaces. The
 * hit strip has to span the gap to be grabbable, but the gap's boundaries are
 * the two surfaces' own edges — so a rule drawn at the strip's edge lands ON one
 * of them and reads as that surface's border. Centred, it is a rule in the gap,
 * touching neither.
 */
export type PanelResizeLinePlacement = 'edge' | 'center';

interface PanelResizeHandleProps {
  /**
   * Draw the rule at rest, in the same hairline the property panel puts
   * between its categories.
   *
   * Off by default: a handle on a panel's outer edge usually sits against a
   * border that surface already draws, and a second rule there would double up.
   * A handle DIVIDING two regions of one surface has no such border, and the
   * split is invisible without it.
   */
  showSeparator?: boolean;
  /**
   * What this handle resizes, in the reader's own words — "Resize Layers".
   *
   * The default names the ACT, which is all a panel that is the only resizable
   * thing on its edge needs. A surface stacking SEVERAL resizable regions has
   * to name each one: three separators reading "Resize panel" are one control
   * repeated three times to anyone who cannot see where they sit.
   */
  label?: string;
  /**
   * Where the rule is drawn across the hit strip. Defaults to `edge`, which is
   * the handle every existing caller has: it sits ON the boundary it moves.
   */
  linePlacement?: PanelResizeLinePlacement;
}

/**
 * Drag handle on the panel's inner edge — the right edge when the panel sits on
 * the left, the bottom edge when it sits on top, and so on. Thin hit-area with
 * a subtle highlight line that brightens on hover / active. Positioned
 * absolutely against its owning docked, floating, or split panel surface.
 */
export function PanelResizeHandle({
  showSeparator = false,
  label = 'Resize panel',
  linePlacement = 'edge',
}: PanelResizeHandleProps = {}) {
  const { state, meta } = usePanelContext();
  const bindings = usePanelResizeDrag();
  const onKeyDown = usePanelResizeKeyboard();

  if (state.collapsed) return null;

  const axis = panelAxis(state.side);
  const edge = EDGE_CLASS[state.side];
  const { hit, line } = AXIS_CLASS[axis];
  const centered = linePlacement === 'center';
  // The cross-axis classes (`left-0 w-full` / `top-0 h-full`) are kept either
  // way; only the placement along the panel's OWN axis moves, and it moves from
  // a class to a style because half-of-the-strip is not a class.
  const lineStyle =
    axis === 'x'
      ? { width: LINE_THICKNESS, ...(centered && { left: LINE_CENTER_OFFSET }) }
      : {
          height: LINE_THICKNESS,
          ...(centered && { top: LINE_CENTER_OFFSET }),
        };

  return (
    <div
      role='separator'
      // The orientation of the LINE, not of the drag: a panel resized along x
      // is separated by a vertical rule.
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={meta.minSize}
      aria-valuemax={meta.maxSize}
      aria-valuenow={state.size}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`group absolute ${edge} ${hit} z-50 touch-none`}
      {...bindings}
    >
      <div
        className={`absolute ${centered ? '' : edge} ${line} ${
          showSeparator ? 'bg-[var(--panel-separator)]' : 'bg-transparent'
        } transition-colors group-hover:bg-primary/60 group-active:bg-primary`}
        style={lineStyle}
      />
    </div>
  );
}
