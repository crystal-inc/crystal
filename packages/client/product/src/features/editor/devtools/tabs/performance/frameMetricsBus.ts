/**
 * DEV-only module-level pub/sub bridging the live engine's per-frame metrics sink
 * to the React perf overlay. The engine is created INSIDE `useCanvasEngine` and
 * isn't exposed to the component tree, so rather than thread an engine ref through
 * context we publish each frame's sample onto this bus and let the overlay
 * subscribe. Production builds strip the overlay (its `import.meta.env.DEV` gate).
 * The engine measures only while a subscriber exists: its sink arms per-frame
 * sampling, interaction-cost counting and a latency probe that reads the drawing
 * buffer, so the bus tells it when somebody starts and stops watching.
 *
 * The bus also tracks whether the render-core backend has come up yet
 * (`render-core` vs `loading`) so the overlay shows "render-core not active"
 * before the engine's first metrics frame.
 */

import type { ProfilerFrame } from './profilerReducers';

/** Which renderer backend is currently driving the canvas. */
export type ProfilerBackend = 'loading' | 'render-core';

type FrameListener = (frame: ProfilerFrame) => void;
type BackendListener = (backend: ProfilerBackend) => void;

const frameListeners = new Set<FrameListener>();
const backendListeners = new Set<BackendListener>();
let backend: ProfilerBackend = 'loading';

export interface ProfilerCanvasViewport {
  readonly deviceWidth: number;
  readonly deviceHeight: number;
  readonly devicePixelRatio: number;
}

type CanvasViewportReader = () => ProfilerCanvasViewport;

interface CanvasViewportRegistration {
  readonly read: CanvasViewportReader;
}

let activeCanvasViewport: CanvasViewportRegistration | null = null;

/**
 * Publish the active engine-owned device viewport. The returned release only
 * clears its own registration, so stale engine teardown cannot erase a newer
 * canvas.
 */
export function registerProfilerCanvasViewport(
  read: CanvasViewportReader,
): () => void {
  const registration = { read };
  activeCanvasViewport = registration;
  return () => {
    if (activeCanvasViewport === registration) activeCanvasViewport = null;
  };
}

/** Read the current engine-owned viewport when a recording starts. */
export function readProfilerCanvasViewport(): ProfilerCanvasViewport | null {
  return activeCanvasViewport?.read() ?? null;
}

/** Publish one frame's metrics sample (called by the engine sink in dev). */
export function publishFrameMetrics(frame: ProfilerFrame): void {
  for (const cb of frameListeners) cb(frame);
}

type FrameMetricsHandler = (watching: boolean) => void;
let frameMetricsHandler: FrameMetricsHandler | null = null;
let watching = false;

function updateWatching(): void {
  const next = frameListeners.size > 0;
  if (next === watching) return;
  watching = next;
  frameMetricsHandler?.(watching);
}

/**
 * The engine registers (or clears with `null`) the switch that installs its
 * metrics sink. It is called with the current state on registration and again
 * whenever the first subscriber arrives or the last one leaves.
 */
export function registerFrameMetricsHandler(
  handler: FrameMetricsHandler | null,
): void {
  frameMetricsHandler = handler;
  handler?.(watching);
}

/** Subscribe to per-frame metrics. Returns an unsubscribe. */
export function subscribeFrameMetrics(cb: FrameListener): () => void {
  frameListeners.add(cb);
  updateWatching();
  return () => {
    frameListeners.delete(cb);
    updateWatching();
  };
}

/** Record which backend is live; notifies backend subscribers on a change. */
export function setProfilerBackend(next: ProfilerBackend): void {
  if (next === backend) return;
  backend = next;
  for (const cb of backendListeners) cb(backend);
}

/** Read the current backend (for an overlay's first render before a change fires). */
export function getProfilerBackend(): ProfilerBackend {
  return backend;
}

/** Subscribe to backend changes. Returns an unsubscribe. */
export function subscribeProfilerBackend(cb: BackendListener): () => void {
  backendListeners.add(cb);
  return () => backendListeners.delete(cb);
}

// ── DEBUG CONTROL CHANNEL (overlay → engine) ─────────────────────────────────
// The overlay can't reach the engine directly (same reason as the metrics sink),
// so the engine registers its tile-debug toggle here and the overlay calls it.
type DebugTilesHandler = (on: boolean) => void;
let debugTilesHandler: DebugTilesHandler | null = null;
let debugTilesOn = false;

/** The engine registers (or clears with `null`) its tile-debug toggle. On
 * (re)registration the current state is re-applied so a page switch keeps it. */
export function registerDebugTilesHandler(h: DebugTilesHandler | null): void {
  debugTilesHandler = h;
  if (h) h(debugTilesOn);
}

/** The overlay flips the render-core tile-boundary debug overlay. */
export function setDebugTilesOverlay(on: boolean): void {
  debugTilesOn = on;
  debugTilesHandler?.(on);
}

/** Current tile-debug overlay state (for the checkbox's initial render). */
export function getDebugTilesOverlay(): boolean {
  return debugTilesOn;
}

// ── PHANTOM-CHECK CONTROL CHANNEL (overlay → engine) ─────────────────────────
// Same pattern: the engine registers its phantom-pixel-probe toggle here and the
// overlay flips it. Off by default — the per-tile re-bake + read-back is costly.
type PhantomCheckHandler = (on: boolean) => void;
let phantomCheckHandler: PhantomCheckHandler | null = null;
let phantomCheckOn = false;

/** The engine registers (or clears with `null`) its phantom-check toggle. On
 * (re)registration the current state is re-applied so a page switch keeps it. */
export function registerPhantomCheckHandler(
  h: PhantomCheckHandler | null,
): void {
  phantomCheckHandler = h;
  if (h) h(phantomCheckOn);
}

/** The overlay flips the render-core phantom-pixel correctness probe. */
export function setPhantomCheckOverlay(on: boolean): void {
  phantomCheckOn = on;
  phantomCheckHandler?.(on);
}

/** Current phantom-check state (for the checkbox's initial render). */
export function getPhantomCheckOverlay(): boolean {
  return phantomCheckOn;
}
