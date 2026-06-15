/**
 * DEV-only module-level pub/sub bridging the live engine's per-frame metrics sink
 * to the React perf overlay. The engine is created INSIDE `useCanvasEngine` and
 * isn't exposed to the component tree, so rather than thread an engine ref through
 * context we publish each frame's sample onto this bus and let the overlay
 * subscribe. Production builds strip the overlay (its `import.meta.env.DEV` gate),
 * and nothing publishes when the overlay never subscribes — so this is dev-tooling
 * plumbing only.
 *
 * The bus also tracks which backend is live (`render-core` vs `pixi` vs
 * `loading`) so the overlay degrades gracefully under the PixiJS kill-switch
 * (no render-core metrics → show "render-core not active").
 */

import type { ProfilerFrame } from './profilerReducers';

/** Which renderer backend is currently driving the canvas. */
export type ProfilerBackend = 'loading' | 'render-core' | 'pixi';

type FrameListener = (frame: ProfilerFrame) => void;
type BackendListener = (backend: ProfilerBackend) => void;

const frameListeners = new Set<FrameListener>();
const backendListeners = new Set<BackendListener>();
let backend: ProfilerBackend = 'loading';

/** Publish one frame's metrics sample (called by the engine sink in dev). */
export function publishFrameMetrics(frame: ProfilerFrame): void {
  for (const cb of frameListeners) cb(frame);
}

/** Subscribe to per-frame metrics. Returns an unsubscribe. */
export function subscribeFrameMetrics(cb: FrameListener): () => void {
  frameListeners.add(cb);
  return () => frameListeners.delete(cb);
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
