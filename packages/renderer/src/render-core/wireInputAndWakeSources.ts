// packages/renderer/src/render-core/wireInputAndWakeSources.ts
//
// One-time INPUT + WAKE wiring for `RenderCoreCanvasEngine`, factored OUT of the
// engine's `init()` so the shell keeps only its frame-loop driver. Attaches the
// six pointer listeners (routing raw pointer events into the InteractionLayer,
// with pointer capture for off-canvas drag) AND subscribes the render-on-demand
// wake sources (state / presence / token store) that PUSH a change signal
// (7f.2). Returns a SINGLE `teardown()` disposer that removes every listener and
// runs every unsubscribe — so `destroy()` no longer re-lists the same six
// listeners inline (the previous add-in-`init` / remove-in-`destroy` split, an
// easy place for the two lists to drift, collapses into this one owner).
import { selectedNodeIds } from '../selection/projectSceneSelection';
import type { CanvasStateProvider } from '../types';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  type PresenceProvider,
} from '../core/PresenceProvider';
import type { WakeSource } from './readback/renderCoreFrameMetrics';

/**
 * What the engine hands the input/wake wiring. The four pointer handlers are the
 * engine's own bound (arrow-fn) fields — captured here so add + remove use the
 * IDENTICAL references (removeEventListener is reference-equality). `wake` is the
 * push-path signal the engine also feeds `ctx.requestRender`; every wake source
 * fires it.
 */
export interface WireInputAndWakeSourcesDeps {
  /** The GL canvas the pointer listeners attach to. */
  canvas: HTMLCanvasElement;
  /** The host's state provider — subscribed as a wake source. */
  state: CanvasStateProvider;
  /** The host's presence provider — subscribed as a wake source. */
  presence: PresenceProvider;
  /** Engine's `pointerdown` handler (captures the pointer + routes it). */
  onPointerDown: (e: PointerEvent) => void;
  /** Engine's `pointermove` handler. */
  onPointerMove: (e: PointerEvent) => void;
  /** Engine's `pointerup` / `pointercancel` / `lostpointercapture` handler. */
  onPointerUp: (e: PointerEvent) => void;
  /** Engine's `pointerleave` handler (clears hover). */
  onPointerLeave: (e: PointerEvent) => void;
  /**
   * Push a change signal (state-dirty latch + invalidate + wake), naming the
   * subscription it came from. Four sources subscribe here and they behave
   * differently — a presence gesture fires per pointer move, a variable-store
   * change is rare — so the frame that runs records WHICH one ran it rather
   * than only that something did.
   */
  wake: (source: WakeSource) => void;
}

/**
 * Attach the six pointer listeners + subscribe the three wake sources, returning
 * the single disposer that tears them all down. Behavior-identical to the inline
 * `init` wiring it replaces: same listeners on the same events, same wake-source
 * subscriptions (the optional token-store subscribe is skipped when absent),
 * same `wake` fired on each. Everything attached is removed by the returned
 * `teardown` — call it once from `destroy()`; a `destroy()` after a partial init
 * (this was never called) leaves the teardown reference `null`, so guard the call.
 */
export function wireInputAndWakeSources(
  deps: WireInputAndWakeSourcesDeps,
): () => void {
  const {
    canvas,
    state,
    presence,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave,
    wake,
  } = deps;

  let pointer: { x: number; y: number } | null = null;
  let lastView = '';
  const publishView = () => {
    if (!presence.publishLocalViewState) return;
    const viewport = state.getViewport();
    const cursor = pointer
      ? {
          x: (pointer.x - viewport.x) / viewport.scale,
          y: (pointer.y - viewport.y) / viewport.scale,
        }
      : null;
    const view = {
      pageId: state.getActivePageId(),
      cursor,
      selectedNodeIds: [...selectedNodeIds(state.getSelection())],
      tool: state.getActiveTool().activeTool,
    };
    const key = JSON.stringify(view);
    if (key === lastView) return;
    lastView = key;
    presence.publishLocalViewState(view);
  };
  const trackPointer = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    publishView();
  };
  const leavePointer = () => {
    pointer = null;
    publishView();
  };
  canvas.addEventListener('pointermove', trackPointer);
  canvas.addEventListener('pointerdown', trackPointer);
  canvas.addEventListener('pointerleave', leavePointer);
  publishView();

  // Pointer input → InteractionLayer, with pointer capture for off-canvas drag.
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('lostpointercapture', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);

  // Wake sources — the JS shell PUSHES a change signal (7f.2) so the loop polls
  // only on a real change, not on every woken (e.g. drain) frame.
  const unsubs: Array<() => void> = [];
  unsubs.push(
    state.subscribe(() => {
      publishView();
      wake('state');
    }),
  );
  unsubs.push(presence.subscribe(() => wake('presence')));
  unsubs.push(
    presence.subscribeKeyed(CANVAS_BACKGROUND_GESTURE_SLOT, () =>
      wake('canvas-background'),
    ),
  );
  const varStore = state.getTokenStore?.();
  if (varStore?.subscribe) {
    unsubs.push(varStore.subscribe(() => wake('variables')));
  }

  return (): void => {
    for (const unsub of unsubs) unsub();
    pointer = null;
    publishView();
    canvas.removeEventListener('pointermove', trackPointer);
    canvas.removeEventListener('pointerdown', trackPointer);
    canvas.removeEventListener('pointerleave', leavePointer);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('lostpointercapture', onPointerUp);
    canvas.removeEventListener('pointerleave', onPointerLeave);
  };
}
