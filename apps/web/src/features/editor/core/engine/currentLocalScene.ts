/**
 * Module-level singleton holding the live canvas engine's `LocalScene` — the
 * ephemeral overlay BOTH backends merge over the committed scene on read
 * (PixiJS `getEffectiveNode`, render-core `mergeLocalScene`).
 *
 * The engine owns exactly one `LocalScene` (on its `EngineContext`); it is the
 * SAME instance the preview consumer writes AI ghosts to and the renderer reads.
 * Non-canvas code that wants to preview onto that overlay — the property panel's
 * `useLiveEditSession` scrub previews — needs a handle to it, but the instance lives
 * inside the `useCanvasEngine` closure. This accessor mirrors `currentDoc.ts`:
 * engine bootstrap (`useCanvasEngine.wireAncillary`) publishes the live scene
 * here and clears it on teardown / mid-session fallback.
 *
 * `null` before the engine mounts (picker / boot screen) and after it tears
 * down. A `useLiveEditSession` binding reads it at first preview; when null the edit
 * is inert (previews no-op) rather than throwing — the property panel only
 * renders once the engine is live, so this guards the initialization race, not a
 * real runtime path.
 */

import type { LocalScene } from '@repo/engine/scene';

let current: LocalScene | null = null;
const listeners = new Set<() => void>();

export function getCurrentLocalScene(): LocalScene | null {
  return current;
}

export function setCurrentLocalScene(localScene: LocalScene | null): void {
  if (current === localScene) return;
  current = localScene;
  for (const listener of listeners) listener();
}

export function subscribeCurrentLocalScene(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
