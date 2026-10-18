import { useCallback, useRef, type ReactNode } from 'react';
import { hasMod } from '@repo/shared';
import type { ViewportState } from '@repo/engine/geometry';
import { useFocusMode } from '../core/hooks/useFocusMode';
import { useFocusOverlay } from '../core/hooks/useFocusOverlay';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import {
  FocusOverlayContext,
  useFocusOverlayContext,
} from './FocusOverlayContext';
import { FocusBar } from './FocusBar';

/** A press that travels further than this pans the canvas instead of exiting. */
const DRAG_THRESHOLD_PX = 4;

const Z_CATCHER = 49;
const Z_TWIN = 50;
const Z_BAR = 51;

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
  panning: boolean;
}

/**
 * The transparent layer over the dimmed canvas (render-core paints the dim):
 * a click exits Focus, a drag pans and the wheel pans or zooms, so the canvas
 * stays navigable while no editor tool can act on it.
 */
function Catcher() {
  const { actions } = useFocusOverlayContext();
  const press = useRef<Press | null>(null);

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
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0 && event.button !== 1) return;
        press.current = {
          pointerId: event.pointerId,
          button: event.button,
          x: event.clientX,
          y: event.clientY,
          viewport: actions.viewport(),
          panning: false,
        };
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
        press.current = null;
        if (!current.panning && current.button === 0) actions.exit();
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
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

/** Places the bar above the twin's top-left. */
function Bar({ children }: { children: ReactNode }) {
  const { state } = useFocusOverlayContext();
  if (!state.bar) return null;
  return (
    <div
      style={{
        position: state.positioning,
        left: state.bar.x,
        top: state.bar.y,
        zIndex: Z_BAR,
      }}
    >
      {children}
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
      <FocusOverlay.Bar>
        <FocusBar.Root>
          <FocusBar.Title />
          <FocusBar.DevicePicker />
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
FocusOverlay.Bar = Bar;
