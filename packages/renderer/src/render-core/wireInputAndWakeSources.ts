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
import { screenToWorld } from '@repo/engine/geometry';
import { selectedNodeIds } from '../selection/projectSceneSelection';
import type { CanvasStateProvider } from '../types';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  type PresenceProvider,
} from '../core/PresenceProvider';
import type { WakeSource } from './readback/renderCoreFrameMetrics';
import type { ProgramPointerTracker } from './engine/ProgramPointerTracker';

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
   * Where the pointer is over the canvas: the one record the collaboration
   * cursor and the pointer programs read. Updated here on every pointer
   * move / press / release / leave, and cleared when the window loses focus.
   */
  pointer: ProgramPointerTracker;
  /** The pointer programs read changed (moved, pressed, released, left). */
  onProgramPointerChange: () => void;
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
    pointer,
    onProgramPointerChange,
    wake,
  } = deps;

  // This runs on every pointer move and every state change, so it must not
  // cost the size of the selection: the id list is rebuilt only when the
  // selection VALUE changes, and "did the view change" compares the parts
  // instead of serializing the whole view.
  let lastSelection: ReturnType<CanvasStateProvider['getSelection']> | null =
    null;
  let lastSelectedIds: readonly string[] = [];
  let lastPublished: {
    pageId: string;
    cursorX: number | null;
    cursorY: number | null;
    selectedIds: readonly string[];
    tool: string;
  } | null = null;
  const publishView = () => {
    if (!presence.publishLocalViewState) return;
    const screen = pointer.screenPosition();
    const cursor = screen
      ? screenToWorld(screen.x, screen.y, state.getViewport())
      : null;
    const selection = state.getSelection();
    if (selection !== lastSelection) {
      const ids = [...selectedNodeIds(selection)];
      lastSelection = selection;
      // Two selection values naming the same ids are one published view.
      if (
        ids.length !== lastSelectedIds.length ||
        ids.some((id, index) => id !== lastSelectedIds[index])
      ) {
        lastSelectedIds = ids;
      }
    }
    const pageId = state.getActivePageId();
    const tool = state.getActiveTool().activeTool;
    const cursorX = cursor ? cursor.x : null;
    const cursorY = cursor ? cursor.y : null;
    if (
      lastPublished !== null &&
      lastPublished.pageId === pageId &&
      lastPublished.cursorX === cursorX &&
      lastPublished.cursorY === cursorY &&
      lastPublished.selectedIds === lastSelectedIds &&
      lastPublished.tool === tool
    ) {
      return;
    }
    lastPublished = {
      pageId,
      cursorX,
      cursorY,
      selectedIds: lastSelectedIds,
      tool,
    };
    presence.publishLocalViewState({
      pageId,
      cursor,
      selectedNodeIds: lastSelectedIds as string[],
      tool,
    });
  };
  const trackPointer = (event: PointerEvent) => {
    if (pointer.track(event, canvas)) onProgramPointerChange();
    publishView();
  };
  // A release only changes what programs read (pressed); the cursor stays.
  const releasePointer = (event: PointerEvent) => {
    if (pointer.track(event, canvas)) onProgramPointerChange();
  };
  // A cancelled pointer releases the button but keeps its last real position:
  // neither the program pointer nor the cursor jumps to the cancel's
  // coordinates.
  const cancelPointer = () => {
    if (pointer.release()) onProgramPointerChange();
  };
  const leavePointer = () => {
    if (pointer.leave()) onProgramPointerChange();
    publishView();
  };
  // A window that loses focus stops reporting the pointer: programs and
  // collaborators see it gone rather than frozen where it last was.
  const blurWindow = () => {
    if (pointer.leave()) onProgramPointerChange();
    publishView();
  };
  canvas.addEventListener('pointermove', trackPointer);
  canvas.addEventListener('pointerdown', trackPointer);
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', cancelPointer);
  canvas.addEventListener('pointerleave', leavePointer);
  window.addEventListener('blur', blurWindow);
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
    pointer.leave();
    publishView();
    canvas.removeEventListener('pointermove', trackPointer);
    canvas.removeEventListener('pointerdown', trackPointer);
    canvas.removeEventListener('pointerup', releasePointer);
    canvas.removeEventListener('pointercancel', cancelPointer);
    canvas.removeEventListener('pointerleave', leavePointer);
    window.removeEventListener('blur', blurWindow);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('lostpointercapture', onPointerUp);
    canvas.removeEventListener('pointerleave', onPointerLeave);
  };
}
