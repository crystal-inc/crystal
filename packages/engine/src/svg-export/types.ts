/**
 * Public types for the engine → SVG serializer. Mirrors `svg-import/types.ts`
 * in the opposite direction: instead of a `SkipReport` of import losses, an
 * `SvgLossyReport` of export losses.
 */

/**
 * A construct the SVG serialization can't represent faithfully. Every lossy
 * conversion adds an entry (Rule 2: never-silent) — the serializer downgrades
 * the output AND records why.
 *
 *  - `gradient-unsupported`        — angular / diamond gradient flattened to a solid.
 *  - `backdrop-unsupported`        — `backgroundBlur` effect has no SVG equivalent.
 *  - `squircle-approximated`       — corner smoothing approximated as plain rounded corners.
 *  - `stroke-alignment-approximated` — inside/outside stroke approximated as SVG's center stroke.
 *  - `blend-mode-unsupported`      — a per-fill / per-stroke blend mode not applied.
 *  - `text-unpositioned`           — text emitted without a `TextGeometryProvider` (single block).
 *  - `arrowhead-unsupported`       — a line/arrow's arrowheads not emitted as geometry.
 *  - `image-attributes-dropped`    — an image's fit / tone adjustments / crop / tile scale
 *                                    not represented in the SVG `<image>` (only `src` + box).
 */
export type SvgLossyKind =
  | 'gradient-unsupported'
  | 'backdrop-unsupported'
  | 'squircle-approximated'
  | 'stroke-alignment-approximated'
  | 'blend-mode-unsupported'
  | 'text-unpositioned'
  | 'arrowhead-unsupported'
  | 'image-attributes-dropped';

export interface SvgLossyEntry {
  kind: SvgLossyKind;
  count: number;
  details?: string[];
}

export interface SvgLossyReport {
  lossy: SvgLossyEntry[];
}

/**
 * One styled text run within a positioned line, in NODE-LOCAL paint coords.
 * `xOffset` is the run's inline offset within its line; the style fields are
 * resolved by the caller (apps/web) from the PM doc, matched to the geometry
 * run by PM span. `fill` is any CSS color string.
 */
export interface PositionedTextRun {
  xOffset: number;
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  fill: string;
  textDecoration?: string;
}

/**
 * A positioned text line for a text node, in NODE-LOCAL paint coords (the
 * render-core layout snapshot's coordinate space).
 */
export interface PositionedTextLine {
  /** Line inline origin (x-origin), node-local. Alignment/indent already folded in. */
  x: number;
  /** Block-start + baseline, node-local — the `y` a `<tspan>` sits on. */
  baseline: number;
  runs: PositionedTextRun[];
}

/**
 * Injected source of positioned text geometry. Implemented by apps/web against
 * render-core's `decodeLayoutSnapshot` read-back; absent in the headless path
 * (the serializer then falls back to a single unpositioned `<text>` block and a
 * `text-unpositioned` lossy entry). Returning `null` for a node means "no
 * cached layout" — same fallback.
 */
export interface TextGeometryProvider {
  getPositionedText(nodeId: string): PositionedTextLine[] | null;
}

export interface SerializeSvgOptions {
  /** Positioned text geometry. Absent → best-effort single-block text (lossy). */
  text?: TextGeometryProvider;
  /**
   * `true` (default) clips the export to the root node's box (viewBox = node
   * box). `false` uses the axis-aligned union bounds of the subtree.
   */
  contentsOnly?: boolean;
  /** Decimal places for coordinate output. Default 3. */
  precision?: number;
}
