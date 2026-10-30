import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { hasMod } from '@repo/shared';
import type { ViewportState } from '@repo/engine/geometry';
import { COMPONENT_SELECTION_COLOR } from '@repo/renderer/config';
import { useFocusMode } from '../core/hooks/useFocusMode';
import {
  useFocusOverlay,
  type FocusInspectShape,
} from '../core/hooks/useFocusOverlay';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import {
  FocusOverlayContext,
  useFocusOverlayContext,
} from './FocusOverlayContext';
import { FocusBar } from './FocusBar';
import { FocusResizeHandle } from './FocusResizeHandle';

/** A press that travels further than this pans the canvas instead of exiting. */
const DRAG_THRESHOLD_PX = 4;

const Z_CATCHER = 49;
const Z_TWIN = 50;
/** Same layer as the twin, painted after it, so it sits above and below the bar. */
const Z_INSPECT = 50;
const Z_BAR = 51;

/**
 * The canvas chrome's own strokes: hover 1.5 CSS px, selection a 1 px
 * hairline (render-core `HOVER_STROKE_PX` / `HAIRLINE_PX`), in the theme's
 * `--selection` colour the state provider hands the chrome, or the component
 * accent (`COMPONENT_SELECTION_COLOR`, wire `0xRRGGBBAA`) for component-family
 * layers.
 */
const HOVER_STROKE_PX = 1.5;
const SELECTION_STROKE_PX = 1;
const ORDINARY_STROKE = 'var(--selection)';
const COMPONENT_STROKE = `#${(COMPONENT_SELECTION_COLOR >>> 8).toString(16).padStart(6, '0')}`;

function Root({ frameId, children }: { frameId: string; children: ReactNode }) {
  const model = useFocusOverlay(frameId);
  return <FocusOverlayContext value={model}>{children}</FocusOverlayContext>;
}

interface Press {
  readonly pointerId: number;
  readonly button: number;
  readonly x: number;
  readonly y: number;
  readonly viewport: ViewportState;
  /**
   * Pressed with Space held or with the middle button: the canvas's own pan
   * press, which pans from the first pixel and never exits.
   */
  readonly pan: boolean;
  panning: boolean;
}

/**
 * The transparent layer over the dimmed canvas (render-core paints the dim):
 * a click exits Focus, a drag pans (with or without Space held, as on the
 * canvas) and the wheel pans or zooms, so the canvas stays navigable while no
 * editor tool can act on it. While Space is held the twin lets presses through
 * to this layer too, so a Space-drag over the twin pans exactly as one over the
 * dimmed canvas does.
 */
function Catcher() {
  const { state, actions } = useFocusOverlayContext();
  const press = useRef<Press | null>(null);
  const [grabbing, setGrabbing] = useState(false);

  // Native, non-passive: the wheel must not also scroll or zoom the page.
  const attachWheel = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return undefined;
      const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        event.stopPropagation();
        actions.wheel({
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          zoom: hasMod(event),
          horizontal: event.shiftKey,
          clientX: event.clientX,
          clientY: event.clientY,
        });
      };
      element.addEventListener('wheel', onWheel, { passive: false });
      return () => element.removeEventListener('wheel', onWheel);
    },
    [actions],
  );

  const release = () => {
    press.current = null;
    setGrabbing(false);
  };

  return (
    <div
      ref={attachWheel}
      role='presentation'
      aria-label='Dimmed canvas'
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: Z_CATCHER,
        background: 'transparent',
        cursor: grabbing ? 'grabbing' : state.panHold ? 'grab' : undefined,
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onMouseDown={(event) => {
        // A Space-held press keeps keyboard focus where it is: in the twin,
        // that is the frame that will see Space released.
        if (state.panHold) event.preventDefault();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0 && event.button !== 1) return;
        const pan = state.panHold || event.button === 1;
        press.current = {
          pointerId: event.pointerId,
          button: event.button,
          x: event.clientX,
          y: event.clientY,
          viewport: actions.viewport(),
          pan,
          panning: pan,
        };
        if (pan) setGrabbing(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        const current = press.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const dx = event.clientX - current.x;
        const dy = event.clientY - current.y;
        if (!current.panning && Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return;
        current.panning = true;
        actions.setViewport({
          x: current.viewport.x + dx,
          y: current.viewport.y + dy,
        });
      }}
      onPointerUp={(event) => {
        event.stopPropagation();
        const current = press.current;
        if (!current || current.pointerId !== event.pointerId) return;
        release();
        if (!current.panning && current.button === 0) actions.exit();
      }}
      onPointerCancel={release}
    />
  );
}

/** The live HTML twin, drawn 1:1 over its frame at the canvas zoom. */
function Twin() {
  const { state, meta } = useFocusOverlayContext();
  const { twinKey, attachTwin } = meta;
  const { rect } = state;
  return (
    <iframe
      key={twinKey}
      ref={attachTwin}
      title={`Focus · ${state.name}`}
      sandbox='allow-scripts'
      style={
        rect
          ? {
              position: state.positioning,
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
              transform: `scale(${rect.scale})${rect.rotation !== 0 ? ` rotate(${rect.rotation}deg)` : ''}`,
              transformOrigin: '0 0',
              border: 0,
              zIndex: Z_TWIN,
              background: 'transparent',
              // Space held: presses fall through to the catcher, which pans.
              pointerEvents: state.panHold ? 'none' : undefined,
            }
          : {
              position: state.positioning,
              width: 0,
              height: 0,
              border: 0,
              visibility: 'hidden',
            }
      }
    />
  );
}

function pointsAttr(points: readonly { x: number; y: number }[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(' ');
}

function InspectOutline({
  shape,
  width,
  label,
}: {
  shape: FocusInspectShape;
  width: number;
  label: string;
}) {
  return (
    <polygon
      aria-label={label}
      points={pointsAttr(shape.points)}
      fill='none'
      stroke={shape.componentAccent ? COMPONENT_STROKE : ORDINARY_STROKE}
      strokeWidth={width}
      strokeLinejoin='miter'
    />
  );
}

/**
 * Inspect mode: while the select modifier is held, the canvas's hover and
 * selection outlines drawn over the twin from the twin's own geometry,
 * clipped to the twin. Never takes the pointer.
 */
function Inspect() {
  const { state } = useFocusOverlayContext();
  const clipId = useId();
  const { inspect } = state;
  if (!inspect) return null;
  return (
    <svg
      role='img'
      aria-label='Inspect outlines'
      style={{
        position: state.positioning,
        inset: 0,
        width: '100%',
        height: '100%',
        overflow: 'visible',
        pointerEvents: 'none',
        zIndex: Z_INSPECT,
      }}
    >
      <defs>
        <clipPath id={clipId}>
          <polygon points={pointsAttr(inspect.clip)} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {inspect.hover ? (
          <InspectOutline
            shape={inspect.hover}
            width={HOVER_STROKE_PX}
            label='Hover outline'
          />
        ) : null}
        {inspect.selection.map((shape, index) => (
          <InspectOutline
            key={`${shape.key}|${index}`}
            shape={shape}
            width={SELECTION_STROKE_PX}
            label='Selection outline'
          />
        ))}
      </g>
    </svg>
  );
}

/**
 * Places the bar above the twin's top-left, kept inside the visible canvas on
 * all four sides without measuring it: inside the clamp box, a shrinkable
 * spacer of the wanted offset precedes the bar on each axis, so when the bar
 * would overflow the far edge the spacer gives way and the bar stops at it.
 */
function Bar({ children }: { children: ReactNode }) {
  const { state } = useFocusOverlayContext();
  const { bar } = state;
  if (!bar) return null;
  if (!bar.box)
    return (
      <div
        style={{
          position: state.positioning,
          left: bar.at.x,
          top: bar.at.y,
          zIndex: Z_BAR,
        }}
      >
        {children}
      </div>
    );
  return (
    <div
      style={{
        position: state.positioning,
        left: bar.box.left,
        top: bar.box.top,
        width: bar.box.width,
        height: bar.box.height,
        display: 'flex',
        flexDirection: 'column',
        pointerEvents: 'none',
        zIndex: Z_BAR,
      }}
    >
      <div
        style={{
          flex: '0 1 auto',
          minHeight: 0,
          height: Math.max(0, bar.at.y),
        }}
      />
      <div style={{ display: 'flex', flexShrink: 0 }}>
        <div
          style={{
            flex: '0 1 auto',
            minWidth: 0,
            width: Math.max(0, bar.at.x),
          }}
        />
        <div style={{ flexShrink: 0, pointerEvents: 'auto' }}>{children}</div>
      </div>
    </div>
  );
}

/**
 * Focus mode on the canvas: the selected top-level frame's live twin in place,
 * the dimmed canvas around it and the Focus bar. Renders nothing outside Focus,
 * without a scene, and on a side (non-main) canvas.
 */
export function FocusOverlay() {
  const { frameId } = useFocusMode();
  const session = useOptionalCanvasSession();
  const graph = useSceneGraph();
  if (frameId === null || session?.main === false || graph === null)
    return null;
  return (
    <FocusOverlay.Root frameId={frameId}>
      <FocusOverlay.Catcher />
      <FocusOverlay.Twin />
      <FocusOverlay.Inspect />
      <FocusResizeHandle />
      <FocusOverlay.Bar>
        <FocusBar.Root>
          <FocusBar.Title />
          <FocusBar.DevicePicker />
          <FocusBar.Width />
          <FocusBar.Approximations />
          <FocusBar.Close />
        </FocusBar.Root>
      </FocusOverlay.Bar>
    </FocusOverlay.Root>
  );
}

FocusOverlay.Root = Root;
FocusOverlay.Catcher = Catcher;
FocusOverlay.Twin = Twin;
FocusOverlay.Inspect = Inspect;
FocusOverlay.Bar = Bar;
