/**
 * THE BACKEND-AGNOSTIC TEXT-LAYOUT SOURCE SEAM (Task 9d.2).
 *
 * Under the PixiJS engine the editor caret / selection geometry is computed
 * in-thread via `layoutTextDoc`. Under `RenderCoreCanvasEngine` there is no
 * PixiJS `TextShape`, so caret and baseline consumers can read render-core's
 * glyph-complete layout snapshot.
 *
 * This module is the seam both consumers read: a module-level
 * `TextLayoutSource | null`. The active render-core engine registers a source on
 * init and clears it on destroy; under PixiJS no source is registered, so the
 * seam returns `null` everywhere and every consumer keeps its in-thread path.
 *
 * Intrinsic text sizing is deliberately not exposed here: SceneGeometryProjection
 * owns one deterministic `layoutTextDoc` measurement path. This seam only serves
 * layout snapshots for editing geometry.
 */
import type { LayoutResult } from '../shapes/text/types';

/**
 * Synchronous text-layout read-back, backed by render-core under the fork.
 * Returns `null` on a cache miss (unknown / not-yet-laid-out node).
 */
export interface TextLayoutSource {
  /**
   * Glyph-complete `LayoutResult` for a text node, or `null` on a cache miss
   * (the node hasn't been laid out by render-core's render pre-pass yet).
   */
  getLayoutSnapshot(nodeId: string): LayoutResult | null;
}

let activeSource: TextLayoutSource | null = null;

/**
 * Register the active text-layout source (the render-core engine does this on
 * init). Pass `null` to clear it (on engine destroy / when PixiJS is the active
 * backend). Idempotent.
 */
export function setActiveTextLayoutSource(source: TextLayoutSource | null): void {
  activeSource = source;
}

/** The currently-registered source, or `null` under the PixiJS backend. */
export function getActiveTextLayoutSource(): TextLayoutSource | null {
  return activeSource;
}

/**
 * Read-back-first layout snapshot: the active source's snapshot when present AND
 * non-null, else `null` (the caller falls back to in-thread `layoutTextDoc`).
 * Returns `null` both when no source is registered (PixiJS backend) and when the
 * registered source misses (the render-before-read race).
 */
export function resolveLayoutSnapshotFromSource(nodeId: string): LayoutResult | null {
  return activeSource?.getLayoutSnapshot(nodeId) ?? null;
}
