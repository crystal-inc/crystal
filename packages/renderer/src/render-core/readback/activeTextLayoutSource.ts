/**
 * The text-layout POSITIONS seam — one of the two seams onto render-core's
 * text layout, and the one that carries glyph and line placement.
 *
 * Its consumers are editor SURFACES: the caret, the selection band and the SVG
 * export's `<tspan>` origins. They ask "where on this line does offset N sit",
 * which is a question about positions in a layout that has already been made.
 *
 * **Scene Geometry does not read this seam, and must not.** How big a text node
 * is comes from `text-metrics/activeTextLayoutMetricsProvider` — the SIZING
 * seam — which measures the CURRENT payload synchronously in the frame the
 * change lands. This one answers from render-core's last rendered frame, so a
 * node edited this frame reports its previous content; sizing a box from that
 * is the one-frame-late defect CRY-165 removed. The two seams are held to one
 * authority by `textLayoutSeamBinding.ts`, which asserts they are installed
 * against the same core and serializer.
 *
 * With no source registered, or while the latest authored payload has not yet
 * reached render-core, the seam returns `null`. Consumers fail closed: custom
 * overlays/SVG positions are deferred and navigation falls through to
 * ProseMirror. No second layout implementation is allowed to fabricate a
 * position for a revision render-core has not laid out.
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { LayoutResult } from '../../shapes/text/types';

/**
 * One materialized virtual text occurrence. Its key is scoped to the caller's
 * serialization pass; the effective node carries every instance override that
 * can affect shaping or line breaks.
 */
export interface TextLayoutOccurrence {
  readonly key: string;
  readonly node: BaseNode;
}

/** A canonical answer bound to the exact effective occurrence request. */
export interface TextLayoutOccurrenceSnapshot extends TextLayoutOccurrence {
  readonly layout: LayoutResult;
}

/**
 * Synchronous text-layout read-back backed by render-core.
 * Returns `null` on a cache miss (unknown / not-yet-laid-out node).
 */
export interface TextLayoutSource {
  /**
   * Glyph-complete `LayoutResult` for a text node, or `null` on a cache miss
   * (the node hasn't been laid out by render-core's render pre-pass yet).
   */
  getLayoutSnapshot(nodeId: string): LayoutResult | null;
  /**
   * Exact canonical layout for a materialized occurrence, when this source
   * owns one. Optional because a normal retained-scene source is keyed only by
   * physical node id. Such a source must miss rather than reuse the component
   * source's layout for an overridden occurrence.
   */
  getLayoutSnapshotForOccurrence?(
    occurrence: TextLayoutOccurrence,
  ): TextLayoutOccurrenceSnapshot | null;
}

let activeSource: TextLayoutSource | null = null;
let generation = 0;
const generationListeners = new Set<(generation: number) => void>();

/**
 * Register the active text-layout source (the render-core engine does this on
 * init). Pass `null` to clear it on engine destroy. Idempotent.
 */
export function setActiveTextLayoutSource(
  source: TextLayoutSource | null,
): void {
  activeSource = source;
  notifyTextLayoutSnapshotGeneration();
}

/** Monotonic generation of render-core snapshot availability. */
export function getTextLayoutSnapshotGeneration(): number {
  return generation;
}

/** Subscribe to frame-boundary changes in canonical snapshot availability. */
export function subscribeTextLayoutSnapshots(
  listener: (generation: number) => void,
): () => void {
  generationListeners.add(listener);
  return () => generationListeners.delete(listener);
}

/** Called after render-core completes a frame and its readback cache is current. */
export function notifyTextLayoutSnapshotGeneration(): void {
  generation += 1;
  for (const listener of generationListeners) listener(generation);
}

/** The currently registered source, or `null` when none is attached. */
export function getActiveTextLayoutSource(): TextLayoutSource | null {
  return activeSource;
}

/**
 * The registered source's snapshot when present AND non-null, else `null`.
 * Returns `null` both when no source is registered and when the registered
 * source misses or rejects a stale revision. Callers must defer rather than
 * substitute independently measured geometry.
 */
export function resolveLayoutSnapshotFromSource(
  nodeId: string,
): LayoutResult | null {
  return activeSource?.getLayoutSnapshot(nodeId) ?? null;
}

/**
 * Resolve one virtual occurrence only through an occurrence-aware canonical
 * source. A physical-node snapshot is never a fallback: two instances may
 * share source characters while differing in width, wrapping and positions.
 */
export function resolveOccurrenceLayoutSnapshotFromSource(
  occurrence: TextLayoutOccurrence,
): LayoutResult | null {
  const snapshot =
    activeSource?.getLayoutSnapshotForOccurrence?.(occurrence) ?? null;
  if (
    snapshot === null ||
    snapshot.key !== occurrence.key ||
    snapshot.node !== occurrence.node
  ) {
    return null;
  }
  return snapshot.layout;
}
