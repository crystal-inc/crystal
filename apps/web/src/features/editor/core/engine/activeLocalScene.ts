import type { LocalScene } from '@repo/engine/scene';

/**
 * Module-level pointer to the active engine's `LocalScene` overlay — published
 * by `useCanvasEngine` after engine init, cleared on teardown. Mirrors the
 * `currentDoc` / `setSnapshotProvider` pattern: non-engine code (e.g. an
 * overlay button that wants to stage a ghost preview) reads it without
 * threading the engine instance through React.
 *
 * Consumers decide ghost-vs-committed by which API they call — a ghost goes
 * through here + `applyOpToLocalScene`; a committed node goes through
 * `insertNode`. Neither is forced by any primitive.
 */
let active: LocalScene | null = null;

export function setActiveLocalScene(localScene: LocalScene | null): void {
  active = localScene;
}

export function getActiveLocalScene(): LocalScene | null {
  return active;
}
