// packages/renderer/src/render-core/latency/activeInputLatencyProbe.ts
//
// The seam between the input path and the probe.
//
// Ownership is keyed by the DOM canvas and underlying render-core host owner.
// More than one editor/spike canvas may coexist; neither its interaction path
// nor its native host may discover a different engine's pending identity.

import type { InputGesture } from './inputLatency';
import type {
  InputLatencyProbe,
  InputLatencyReservation as ProbeInputLatencyReservation,
} from './InputLatencyProbe';

/** Builds that can attach a canvas frame-metrics sink. */
export const CANVAS_PROFILER_BUILD =
  import.meta.env.DEV || import.meta.env.VITE_E2E === 'true';

// Recording wrappers share one immutable backend owner. Weak keys live only as
// long as their wrapper; flattening here keeps frame-time lookups constant-time.
// The alias table and its lookups are compiled out of production entirely.
const hostOwners = CANVAS_PROFILER_BUILD ? new WeakMap<object, object>() : null;
const hostOwner = (host: object): object => hostOwners?.get(host) ?? host;

/** Preserve probe ownership/capabilities when a host is transparently wrapped. */
export function inheritInputLatencyHost(wrapper: object, host: object): void {
  hostOwners?.set(wrapper, hostOwner(host));
}

const activeByCanvas = new WeakMap<HTMLCanvasElement, InputLatencyProbe>();
const activeByHost = new WeakMap<object, InputLatencyProbe>();
const presentedFrameSupportByHost = new WeakMap<object, boolean>();
const pixelReadbackCapabilityByHost = new WeakMap<
  object,
  {
    readonly capability: InputLatencyHostPixelReadbackCapability;
  }
>();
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
  readonly viewport: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
  };
}

export type InputLatencyHostPixelReadbackCapability = 'sync' | 'async';

export interface InputLatencyEventReservation {
  readonly inputSeq: number;
  bind(visual: InputVisualState): void;
  cancel(): void;
}

/** Denominator for a recording, including inputs whose receipts are still outstanding. */
export function lastReservedInputSequence(probe: InputLatencyProbe): number {
  return identityState.get(probe)?.inputSeq ?? 0;
}

function reserveInputSequence(probe: InputLatencyProbe): number {
  const state = identityState.get(probe) ?? {
    inputSeq: 0,
    viewportRevision: 0,
    viewport: null,
  };
  state.inputSeq += 1;
  identityState.set(probe, state);
  return state.inputSeq;
}

function bindVisualIdentity(
  probe: InputLatencyProbe,
  inputSeq: number,
  visual: InputVisualState,
) {
  const state = identityState.get(probe) ?? {
    inputSeq: 0,
    viewportRevision: 0,
    viewport: null,
  };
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
    inputSeq,
    sceneRevision: visual.sceneRevision,
    viewportRevision: state.viewportRevision,
  };
}

/**
 * Install the probe every input path reports to. Returns a disposer that
 * uninstalls it — and only it, so a stale disposer cannot detach a newer probe.
 */
export function installInputLatencyProbe(
  canvas: HTMLCanvasElement,
  probe: InputLatencyProbe,
  host?: object,
): () => void {
  if (host !== undefined) host = hostOwner(host);
  activeByCanvas.set(canvas, probe);
  if (host) {
    activeByHost.set(host, probe);
    const supported = presentedFrameSupportByHost.get(host);
    if (supported !== undefined) probe.setPresentedFrameSupported(supported);
  }
  return () => {
    if (activeByCanvas.get(canvas) === probe) activeByCanvas.delete(canvas);
    if (host && activeByHost.get(host) === probe) activeByHost.delete(host);
  };
}

/** Record presentation support for a host and its transparent wrappers. */
export function setInputLatencyHostPresentedFrameSupport(
  host: object,
  supportsPresentedFrames: boolean,
): void {
  host = hostOwner(host);
  presentedFrameSupportByHost.set(host, supportsPresentedFrames);
  activeByHost.get(host)?.setPresentedFrameSupported(supportsPresentedFrames);
}

/**
 * Register whether a host owner can sample a pixel inside the current render
 * turn. Hosts without a registration are in-process and synchronous.
 *
 * The returned disposer removes only this registration. This keeps a stale
 * host teardown from erasing a newer owner that reused the same host object.
 */
export function registerInputLatencyHostPixelReadbackCapability(
  host: object,
  capability: InputLatencyHostPixelReadbackCapability,
): () => void {
  host = hostOwner(host);
  const registration = { capability };
  pixelReadbackCapabilityByHost.set(host, registration);
  return () => {
    if (pixelReadbackCapabilityByHost.get(host) === registration) {
      pixelReadbackCapabilityByHost.delete(host);
    }
  };
}

/** Whether this host owner can synchronously sample pixels for latency. */
export function getInputLatencyHostPixelReadbackCapability(
  host: object,
): InputLatencyHostPixelReadbackCapability {
  return (
    pixelReadbackCapabilityByHost.get(hostOwner(host))?.capability ?? 'sync'
  );
}

/** The probe owned by this exact canvas, or `null`. */
export function getInputLatencyProbe(
  canvas: HTMLCanvasElement,
): InputLatencyProbe | null {
  return activeByCanvas.get(canvas) ?? null;
}

/** The probe installed by the engine that owns this underlying host. */
export function getInputLatencyProbeForHost(
  host: object,
): InputLatencyProbe | null {
  return activeByHost.get(hostOwner(host)) ?? null;
}

/** Reserve sequence and input time synchronously, before handler dispatch. */
export function reserveInputLatency(
  gesture: InputGesture,
  event: { timeStamp: number; clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
): InputLatencyEventReservation | null {
  const probe = activeByCanvas.get(canvas);
  if (!probe || !probe.isEnabled()) return null;
  const inputSeq = reserveInputSequence(probe);
  const token: ProbeInputLatencyReservation | null = probe.reserveInput(
    inputSeq,
    inputTimestamp(event.timeStamp),
    event.clientX,
    event.clientY,
    canvas,
    gesture,
  );
  if (token === null) return null;
  let settled = false;
  return {
    inputSeq,
    bind(visual) {
      if (settled) return;
      settled = true;
      probe.bindInput(token, bindVisualIdentity(probe, inputSeq, visual));
    },
    cancel() {
      if (settled) return;
      settled = true;
      probe.cancelInput(token, 'unsupported');
    },
  };
}

/** Update pointer-local sampling without opening a measured reservation. */
export function observeInputLatencyPointer(
  event: { timeStamp: number; clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
): void {
  const probe = activeByCanvas.get(canvas);
  if (!probe || !probe.isEnabled()) return;
  probe.markInput(
    null,
    inputTimestamp(event.timeStamp),
    event.clientX,
    event.clientY,
    canvas,
  );
}

/** Terminalize every pending or uncommitted input owned by this canvas. */
export function cancelInputLatency(canvas: HTMLCanvasElement): void {
  activeByCanvas.get(canvas)?.cancelPending('unsupported');
}

/**
 * Report one synchronously committed pointer input. This compatibility helper
 * keeps direct callers on the same reserve-then-bind contract.
 */
export function markInputLatency(
  gesture: InputGesture | null,
  event: { timeStamp: number; clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
  visual: InputVisualState,
): void {
  if (gesture === null) {
    observeInputLatencyPointer(event, canvas);
    return;
  }
  reserveInputLatency(gesture, event, canvas)?.bind(visual);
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
