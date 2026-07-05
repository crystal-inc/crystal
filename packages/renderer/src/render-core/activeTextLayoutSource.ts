/**
 * THE BACKEND-AGNOSTIC TEXT-LAYOUT SOURCE SEAM (Task 9d.2).
 *
 * Under the PixiJS engine the editor caret / selection geometry and the
 * auto-resize box-fit are computed in-thread via `layoutTextDoc` (the
 * `LayoutResult` is on-demand, never null). Under the FORKED
 * `RenderCoreCanvasEngine` there is no PixiJS `TextShape`, so that geometry MUST
 * come from render-core's layout READ-BACK (`ReadbackChannel.getLayoutSnapshot`,
 * glyph-complete since 9b.8) and its extents read-back (`textExtents`, C.2).
 *
 * This module is the seam both consumers read: a module-level
 * `TextLayoutSource | null`. The active render-core engine registers a source on
 * init and clears it on destroy; under PixiJS no source is registered, so the
 * seam returns `null` everywhere and every consumer keeps its in-thread path.
 *
 * THE RACE (self-review B4) — NOT latency, a MISS. The read-back snapshot buffer
 * is filled by render-core's `render()` PRE-PASS and returns `null` on a cache
 * miss: a caret/extents read BEFORE `render()` has laid out that node (the FIRST
 * edit frame, a just-scrolled-in node, a node invalidated this frame) gets
 * `null` → MISSING geometry, not lagging. So this seam is read-back-FIRST with a
 * mandatory in-thread FALLBACK on `null`: the consumers (`selectionDecoration`,
 * `TextAutoResizeSystem`) call `resolveLayoutSnapshot` / `resolveTextExtents`,
 * which try the source and fall back to `layoutTextDoc` THAT frame when the
 * source is absent OR returns `null`. The steady state uses the read-back (cheap,
 * glyph-accurate); the fallback covers the race so the caret is never missing on
 * the first edit frame / after invalidation.
 */
import type { LayoutResult } from '../shapes/text/types';

/**
 * Synchronous text-layout read-back, backed by render-core under the fork.
 * Both methods return `null` on a cache miss (unknown / not-yet-laid-out node)
 * so the caller can fall back to in-thread measurement THAT frame.
 */
export interface TextLayoutSource {
  /**
   * Glyph-complete `LayoutResult` for a text node, or `null` on a cache miss
   * (the node hasn't been laid out by render-core's render pre-pass yet).
   */
  getLayoutSnapshot(nodeId: string): LayoutResult | null;
  /**
   * Measured rendered extents of a text node, or `null` on a cache miss.
   * Synchronous — the per-frame auto-resize system reads it inline (the
   * underlying wasm read is a static-buffer decode, no Promise).
   */
  getExtents(nodeId: string): { width: number; height: number } | null;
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

/**
 * Read-back-first extents: the active source's extents when present AND
 * non-null, else `null` (the caller falls back to in-thread measurement).
 */
export function resolveExtentsFromSource(
  nodeId: string,
): { width: number; height: number } | null {
  return activeSource?.getExtents(nodeId) ?? null;
}
