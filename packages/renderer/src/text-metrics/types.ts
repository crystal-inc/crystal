import type { LineHeightValue } from "../shapes/text/types";

/**
 * A pure description of ONE text node's document, box constraints, and resize
 * policy — everything a deep text-layout implementation needs to answer "how
 * big is this text" for exactly one frame.
 *
 * `document` carries the node's paragraphs/runs through the existing TEXT
 * delta section wire format (`encodeText` / `FlatTextDoc` in
 * `render-core/delta/encodeSections.ts`) rather than a second text schema —
 * the same bytes the mirror already knows how to read. `revision` is opaque
 * to the request itself; a provider echoes it back on
 * {@link TextLayoutMetrics.revision} so a caller can assert the metrics it
 * receives were measured against the exact scene state it asked about, not a
 * stale one from a previous frame.
 *
 * This is a request for MEASUREMENT ONLY. It never carries a precomputed
 * advance, a resolved fallback family, a computed line height, or a glyph —
 * those are exactly what the implementation behind
 * {@link TextLayoutMetricsProvider} owns.
 */
export interface TextLayoutMetricsRequest {
  readonly nodeId: string;
  readonly revision: number;
  readonly document: Uint8Array;
  readonly autoResize: "fixed" | "auto-height" | "auto-width" | "auto-both";
  /** Transform box width — the wrap/alignment constraint for modes that use one. */
  readonly boxWidth: number;
  /** Transform box height — the fit/vertical-align constraint for modes that use one. */
  readonly boxHeight: number;
  /**
   * Typing style for a completely empty active document. Empty ProseMirror
   * paragraphs carry no run marks, so an empty document has no font/line-height
   * to read out of `document` until the first character materializes those
   * marks — this is the explicit source until then.
   */
  readonly emptyDocumentStyle?: {
    readonly fontSize: number;
    readonly lineHeight: LineHeightValue;
  };
}

/**
 * The semantic result of measuring a {@link TextLayoutMetricsRequest}. Owns
 * SIZING only — glyph/line positions for caret, selection, and painting keep
 * flowing through the renderer's existing `activeTextLayoutSource` /
 * `installTextLayoutSource` seam, not through this type.
 */
export interface TextLayoutMetrics {
  /** Echoes {@link TextLayoutMetricsRequest.revision} — the same-frame check. */
  readonly revision: number;
  readonly logicalSize: { readonly width: number; readonly height: number };
  /** `null` when the document has no lines to report (e.g. empty and no `emptyDocumentStyle`). */
  readonly firstLine: {
    readonly blockSize: number;
    readonly baselineFromTop: number;
  } | null;
  /**
   * The actual painted/ink extent, in the node's local space. `null` means
   * "no ink" — an empty or whitespace-only document — and callers fall back
   * to the logical box.
   */
  readonly inkBounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

/**
 * The deep text-layout measurement seam. Production installs the canonical
 * render-core implementation; tests install a deterministic fixture at the
 * same seam. This is an in-process/local-substitutable dependency, not a new
 * public engine API — it is an internal adapter of Scene Geometry.
 */
export interface TextLayoutMetricsProvider {
  measureText(request: TextLayoutMetricsRequest): TextLayoutMetrics;
}
