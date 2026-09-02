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
 * With no source registered the seam returns `null`. A surface consumer may
 * then fall back to the in-thread `layoutTextDoc` for POSITIONS — a caret has
 * to be drawn somewhere, and a position that is momentarily approximate
 * corrects itself on the next frame without ever being written to the
 * document. Nothing on the geometry path has an equivalent licence: a box is
 * persisted, so an approximate one is a wrong document rather than a wrong
 * frame.
 */
import type { LayoutResult } from '../../shapes/text/types';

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
}

let activeSource: TextLayoutSource | null = null;

/**
 * Register the active text-layout source (the render-core engine does this on
 * init). Pass `null` to clear it on engine destroy. Idempotent.
 */
export function setActiveTextLayoutSource(source: TextLayoutSource | null): void {
  activeSource = source;
}

/** The currently registered source, or `null` when none is attached. */
export function getActiveTextLayoutSource(): TextLayoutSource | null {
  return activeSource;
}

/**
 * The registered source's snapshot when present AND non-null, else `null`.
 * Returns `null` both when no source is registered and when the registered
 * source misses (the render-before-read race). A SURFACE caller decides what
 * to draw in the meantime; see this module's doc for why no geometry caller
 * may.
 */
export function resolveLayoutSnapshotFromSource(nodeId: string): LayoutResult | null {
  return activeSource?.getLayoutSnapshot(nodeId) ?? null;
}
