import type { CSSProperties, PointerEvent } from 'react';
import { usePanelContext } from '../context/PanelContext';
import { usePanelResizeDrag } from '../hooks/usePanelResizeDrag';
import { usePanelResizeKeyboard } from '../hooks/usePanelResizeKeyboard';
import { panelAxis, type PanelAxis, type PanelSide } from '../geometry';

/**
 * The layout strip reserved for a handle, in pixels. The interactive handle
 * itself is a 24px target centred on the boundary; this smaller number remains
 * the geometry callers use when they reserve a slot between stacked regions.
 *
 * A panel cannot be resized SMALLER than this and stay usable: the handle is
 * positioned against the panel's inner edge, so a panel shorter than its own
 * handle pushes it outside, where a clipping ancestor can put it out of reach.
 * A minimum size is measured against this, never against zero.
 *
 * Keep it in step with the classes below: Tailwind needs them literal, so the
 * two cannot be derived from one another.
 */
export const PANEL_RESIZE_HANDLE_THICKNESS = 6;

/**
 * The handle spans the edge it sits on and is thin across it. Written as whole
 * literal class names so Tailwind can see every one of them.
 */
const AXIS_CLASS: Record<PanelAxis, { hit: string; line: string }> = {
  x: {
    hit: 'top-0 h-full w-6 cursor-col-resize',
    line: 'left-1/2 top-0 h-full -translate-x-1/2',
  },
  y: {
    hit: 'left-0 h-6 w-full cursor-row-resize',
    line: 'top-1/2 left-0 w-full -translate-y-1/2',
  },
};

/**
 * An invisible 24px target straddles the boundary. It makes "near the edge"
 * enough to reveal and grab the handle while leaving its resting state clean.
 */
const PROXIMITY_TARGET_CLASS: Record<PanelAxis, string> = {
  x: 'inset-0',
  y: 'inset-0',
};

/** Centre the full interactive handle on the panel's actual outer edge. */
const EDGE_TARGET_CLASS: Record<PanelSide, string> = {
  left: 'right-0 translate-x-1/2',
  right: 'left-0 -translate-x-1/2',
  top: 'bottom-0 translate-y-1/2',
  bottom: 'top-0 -translate-y-1/2',
};

/**
 * The thin line follows the resized edge and fades away at both ends. It is
 * deliberately absent at rest; the surrounding group reveals it only while
 * the pointer is near the edge, the handle is keyboard-focused, or dragging.
 */
const HOVER_LINE_CLASS: Record<PanelAxis, string> = {
  x: 'left-1/2 h-1/3 min-h-16 max-h-64 -translate-x-1/2 -translate-y-1/2',
  y: 'top-1/2 w-1/3 min-w-16 max-w-64 -translate-x-1/2 -translate-y-1/2',
};

/** Dark grey, not the text's near-black: it says where to grab without drawing an edge. */
const HOVER_LINE_COLOR = 'var(--foreground-subtle)';

const HOVER_LINE_GRADIENT: Record<PanelAxis, string> = {
  x: `linear-gradient(to bottom, transparent 0%, ${HOVER_LINE_COLOR} 35%, ${HOVER_LINE_COLOR} 65%, transparent 100%)`,
  y: `linear-gradient(to right, transparent 0%, ${HOVER_LINE_COLOR} 35%, ${HOVER_LINE_COLOR} 65%, transparent 100%)`,
};

/** Stronger than the optional half-pixel separator drawn at rest. */
const HOVER_LINE_THICKNESS = '1px';

/**
 * Radius of the moving spotlight over a rounded surface's outline.
 *
 * A 56px circle reveals at most 112px of a straight edge. At a corner the same circle catches the
 * adjacent edge, so the highlight bends through the card's actual radius
 * instead of ending as a detached vertical or horizontal stroke.
 */
const ROUNDED_OUTLINE_REACH = 56;

const ROUNDED_OUTLINE_MASK_CENTER: Record<PanelSide, string> = {
  left: '100% var(--panel-resize-indicator-position, 50%)',
  right: '0% var(--panel-resize-indicator-position, 50%)',
  top: 'var(--panel-resize-indicator-position, 50%) 100%',
  bottom: 'var(--panel-resize-indicator-position, 50%) 0%',
};

/**
 * The rule's thickness, matching the section separator it stands in for:
 * half a CSS pixel, i.e. one device pixel on a 2× display. Set as a style
 * rather than a class because `w-px` / `h-px` would draw it twice as heavy.
 */
const LINE_THICKNESS = '0.5px';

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
   * What this handle resizes, in the reader's own words: "Resize Layers".
   *
   * The default names the ACT, which is all a panel that is the only resizable
   * thing on its edge needs. A surface stacking SEVERAL resizable regions has
   * to name each one: three separators reading "Resize panel" are one control
   * repeated three times to anyone who cannot see where they sit.
   */
  label?: string;
  /** Pane described by this separator, when it divides a work area. */
  controls?: string;
  /**
   * Move only the revealed line outward from the panel's geometric edge.
   * The proximity target stays centred on the draggable boundary.
   */
  indicatorOffset?: number;
  /**
   * Make the revealed affordance part of a rounded surface's outline.
   *
   * The handle still owns only the active edge and the same invisible target.
   * Visually, however, it masks a full border-shaped overlay around the cursor,
   * which lets the mark follow either adjacent corner without joining separate
   * surfaces into one continuous rule.
   */
  surfaceRadius?: number;
}

/**
 * Drag handle on the panel's inner edge: the right edge when the panel sits on
 * the left, the bottom edge when it sits on top, and so on. It is visually
 * absent at rest. An invisible target straddles the boundary and reveals a
 * thin dark grey line, fading to transparent at both ends, when the pointer
 * comes near. The optional static hairline continues to describe a real
 * division between regions independently of that hover affordance.
 */
export function PanelResizeHandle({
  showSeparator = false,
  label = 'Resize panel',
  controls,
  indicatorOffset = 0,
  surfaceRadius,
}: PanelResizeHandleProps = {}) {
  const { state, meta } = usePanelContext();
  const bindings = usePanelResizeDrag();
  const onKeyDown = usePanelResizeKeyboard();

  if (state.collapsed) return null;

  const axis = panelAxis(state.side);
  const { hit, line } = AXIS_CLASS[axis];
  const proximityTarget = PROXIMITY_TARGET_CLASS[axis];
  const edgeTarget = EDGE_TARGET_CLASS[state.side];
  const hoverLine = HOVER_LINE_CLASS[axis];
  const indicatorDirection =
    state.side === 'left' || state.side === 'top' ? 1 : -1;
  const signedIndicatorOffset = indicatorOffset * indicatorDirection;
  const indicatorPosition = `calc(50% ${
    signedIndicatorOffset < 0 ? '-' : '+'
  } ${Math.abs(signedIndicatorOffset)}px)`;
  // The cross-axis classes (`left-0 w-full` / `top-0 h-full`) are kept either
  // way; only the placement along the panel's OWN axis moves, and it moves from
  // a class to a style because half-of-the-strip is not a class.
  const lineStyle =
    axis === 'x' ? { width: LINE_THICKNESS } : { height: LINE_THICKNESS };
  const outlineMask = `radial-gradient(circle ${ROUNDED_OUTLINE_REACH}px at ${ROUNDED_OUTLINE_MASK_CENTER[state.side]}, #000 0%, #000 35%, transparent 100%)`;
  const outlineStyle: CSSProperties = {
    border: `${HOVER_LINE_THICKNESS} solid ${HOVER_LINE_COLOR}`,
    borderRadius: surfaceRadius,
    boxSizing: 'border-box',
    maskImage: outlineMask,
    WebkitMaskImage: outlineMask,
    ...(axis === 'x'
      ? {
          top: 0,
          height: '100%',
          width: state.size,
          ...(state.side === 'left' ? { right: '50%' } : { left: '50%' }),
        }
      : {
          left: 0,
          width: '100%',
          height: state.size,
          ...(state.side === 'top' ? { bottom: '50%' } : { top: '50%' }),
        }),
  };
  const updateIndicatorPosition = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerOffset =
      axis === 'x' ? event.clientY - bounds.top : event.clientX - bounds.left;
    const edgeLength = axis === 'x' ? bounds.height : bounds.width;
    const position = Math.min(Math.max(pointerOffset, 0), edgeLength);
    event.currentTarget.style.setProperty(
      '--panel-resize-indicator-position',
      `${position}px`,
    );
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    updateIndicatorPosition(event);
    bindings.onPointerMove(event);
  };

  return (
    <div
      role='separator'
      // The orientation of the LINE, not of the drag: a panel resized along x
      // is separated by a vertical rule.
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={meta.minSize}
      aria-valuemax={meta.maxSize}
      aria-valuenow={state.size}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`group pointer-events-auto absolute ${edgeTarget} ${hit} z-50 touch-none outline-none`}
      {...bindings}
      onPointerEnter={updateIndicatorPosition}
      onPointerMove={onPointerMove}
    >
      <div
        className={`absolute ${line} ${
          showSeparator ? 'bg-[var(--panel-separator)]' : 'bg-transparent'
        }`}
        style={lineStyle}
      />
      <div
        aria-hidden='true'
        className={`absolute overflow-hidden ${proximityTarget}`}
      >
        {surfaceRadius === undefined ? (
          <div
            className={`pointer-events-none absolute ${hoverLine} opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100`}
            style={{
              backgroundImage: HOVER_LINE_GRADIENT[axis],
              ...(axis === 'x'
                ? {
                    width: HOVER_LINE_THICKNESS,
                    top: 'var(--panel-resize-indicator-position, 50%)',
                    ...(indicatorOffset !== 0 && { left: indicatorPosition }),
                  }
                : {
                    height: HOVER_LINE_THICKNESS,
                    left: 'var(--panel-resize-indicator-position, 50%)',
                    ...(indicatorOffset !== 0 && { top: indicatorPosition }),
                  }),
            }}
          />
        ) : null}
      </div>
      {surfaceRadius === undefined ? null : (
        <div
          aria-hidden='true'
          data-panel-resize-outline
          className='pointer-events-none absolute opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100'
          style={outlineStyle}
        />
      )}
    </div>
  );
}
