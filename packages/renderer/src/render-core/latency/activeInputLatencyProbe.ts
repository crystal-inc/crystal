// packages/renderer/src/render-core/latency/activeInputLatencyProbe.ts
//
// The seam between the input path and the probe.
//
// A module-level installed instance, the same shape as the text-layout source
// and `devTrace`'s store: the interaction layer marks input through a function
// that costs one null test when nothing is installed, and the profiler installs
// (and uninstalls) the instance. The alternative — threading a probe through
// `SharedEngineContext` — would put a profiler field on the contract every
// system and handler is typed against, to be read by one of them.
//
// Installation is last-one-wins with a disposer, because more than one engine
// can exist at a time (a spike screen beside the editor) while there is exactly
// one profiler overlay asking the question.

import type { InputGesture } from './inputLatency';
import type { InputLatencyProbe } from './InputLatencyProbe';

let active: InputLatencyProbe | null = null;
const identityState = new WeakMap<
  InputLatencyProbe,
  {
    inputSeq: number;
    viewportRevision: number;
    viewport: { x: number; y: number; scale: number } | null;
  }
>();

export interface InputVisualState {
  readonly sceneRevision: number;
  readonly viewport: { readonly x: number; readonly y: number; readonly scale: number };
}

function nextVisualIdentity(
  probe: InputLatencyProbe,
  visual: InputVisualState,
) {
  const state = identityState.get(probe) ?? {
    inputSeq: 0,
    viewportRevision: 0,
    viewport: null,
  };
  state.inputSeq += 1;
  const viewport = visual.viewport;
  if (
    state.viewport === null ||
    state.viewport.x !== viewport.x ||
    state.viewport.y !== viewport.y ||
    state.viewport.scale !== viewport.scale
  ) {
    state.viewportRevision += 1;
    state.viewport = { ...viewport };
  }
  identityState.set(probe, state);
  return {
    inputSeq: state.inputSeq,
    sceneRevision: visual.sceneRevision,
    viewportRevision: state.viewportRevision,
  };
}

/**
 * Install the probe every input path reports to. Returns a disposer that
 * uninstalls it — and only it, so a stale disposer cannot detach a newer probe.
 */
export function installInputLatencyProbe(probe: InputLatencyProbe): () => void {
  active = probe;
  return () => {
    if (active === probe) active = null;
  };
}

/** The installed probe, or `null`. */
export function getInputLatencyProbe(): InputLatencyProbe | null {
  return active;
}

/**
 * Report one real pointer input.
 *
 * The fast path — and the reason this indirection exists — is the FIRST line:
 * with no probe installed, or with one installed and disarmed, this returns
 * before touching the clock, the DOM or the heap. Nothing about a production
 * frame changes because the profiler exists.
 *
 * `gesture` `null` reports the pointer's position WITHOUT opening a
 * measurement, which is how hover keeps the confirmation lattice anchored where
 * the user is working.
 */
export function markInputLatency(
  gesture: InputGesture | null,
  event: { timeStamp: number; clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
  visual: InputVisualState,
): void {
  const probe = active;
  if (!probe || !probe.isEnabled()) return;
  probe.markInput(
    gesture === null ? null : nextVisualIdentity(probe, visual),
    inputTimestamp(event.timeStamp),
    event.clientX,
    event.clientY,
    canvas,
    gesture ?? undefined,
  );
}

/**
 * The instant the input happened, on the `performance.now()` clock.
 *
 * A `PointerEvent`'s own `timeStamp` is the better answer where it is
 * trustworthy: it predates dispatch, so the delay the browser spent getting the
 * event to JavaScript is inside the measurement rather than lost before it
 * starts. It is not always trustworthy — a synthetic event constructed in a
 * test carries `0`, and a page can be handed an event stamped in the future by
 * a clock adjustment — so anything outside `(0, now]` falls back to reading the
 * clock here, which under-reports rather than inventing.
 */
export function inputTimestamp(eventTimeStamp: number): number {
  const now = performance.now();
  if (
    Number.isFinite(eventTimeStamp) &&
    eventTimeStamp > 0 &&
    eventTimeStamp <= now
  ) {
    return eventTimeStamp;
  }
  return now;
}
