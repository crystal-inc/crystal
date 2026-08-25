// packages/renderer/src/render-core/latency/activeInputLatencyProbe.ts
//
// The seam between the input path and the probe.
//
// Ownership is keyed by both the DOM canvas and the concrete render-core host.
// More than one editor/spike canvas may coexist; neither its interaction path
// nor its native host may discover a different engine's pending identity.

import type { InputGesture } from './inputLatency';
import type { InputLatencyProbe } from './InputLatencyProbe';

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
  readonly viewport: { readonly x: number; readonly y: number; readonly scale: number };
}

export type InputLatencyHostPixelReadbackCapability = 'sync' | 'async';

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
export function installInputLatencyProbe(
  canvas: HTMLCanvasElement,
  probe: InputLatencyProbe,
  host?: object,
): () => void {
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

/** Record the presentation capability of one concrete host object. */
export function setInputLatencyHostPresentedFrameSupport(
  host: object,
  supportsPresentedFrames: boolean,
): void {
  presentedFrameSupportByHost.set(host, supportsPresentedFrames);
  activeByHost.get(host)?.setPresentedFrameSupported(supportsPresentedFrames);
}

/**
 * Register whether one exact host can sample a pixel inside the current render
 * turn. Hosts without a registration are in-process and synchronous.
 *
 * The returned disposer removes only this registration. This keeps a stale
 * host teardown from erasing a newer owner that reused the same host object.
 */
export function registerInputLatencyHostPixelReadbackCapability(
  host: object,
  capability: InputLatencyHostPixelReadbackCapability,
): () => void {
  const registration = { capability };
  pixelReadbackCapabilityByHost.set(host, registration);
  return () => {
    if (pixelReadbackCapabilityByHost.get(host) === registration) {
      pixelReadbackCapabilityByHost.delete(host);
    }
  };
}

/** Whether this exact host can synchronously sample pixels for latency. */
export function getInputLatencyHostPixelReadbackCapability(
  host: object,
): InputLatencyHostPixelReadbackCapability {
  return pixelReadbackCapabilityByHost.get(host)?.capability ?? 'sync';
}

/** The probe owned by this exact canvas, or `null`. */
export function getInputLatencyProbe(
  canvas: HTMLCanvasElement,
): InputLatencyProbe | null {
  return activeByCanvas.get(canvas) ?? null;
}

/** The probe installed by the engine that owns this exact host object. */
export function getInputLatencyProbeForHost(
  host: object,
): InputLatencyProbe | null {
  return activeByHost.get(host) ?? null;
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
  const probe = activeByCanvas.get(canvas);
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
