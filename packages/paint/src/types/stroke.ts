import type { EdgeValues } from '@repo/shared';
import type { Paint } from './paint';
import type { BlendMode } from './blend';

/**
 * Dash line-cap — how each dash segment's ends are shaped (maps 1:1 to Skia's
 * `PaintCap`). `'butt'` (flat) is the default; `'round'` renders a "dotted"
 * pattern (a `[0, gap]` array with round caps draws dots); `'square'` extends
 * the cap by half the stroke width. This is the neutral superset both hosts
 * map to — the mainstream tool's `strokeCap` maps directly, Penpot's preset `strokeStyle`
 * degrades to/from it (see `docs/.../paint-stroke-effect-spec.md` P1.0).
 */
export type StrokeCap = 'butt' | 'round' | 'square';

/**
 * A stroke's thickness — the ONE normalized representation after decode. A
 * stroke is either `uniform` (a single width, the common case) or `per-side`
 * (independent `top / right / bottom / left` widths — a rectangular per-side
 * border). Every consumer reads through the `@repo/paint` stroke-weight helpers
 * (`strokeScalarWidth`, `strokeWeightEdge`, …) rather than branching on `kind`.
 *
 * uniform ↔ per-side conversion is always one explicit op (`expandStrokeWeight`
 * copies the uniform value to all sides; `collapseStrokeWeight` folds an
 * all-equal per-side weight back to uniform).
 */
export type StrokeWeight =
  | { readonly kind: 'uniform'; readonly value: number }
  | { readonly kind: 'per-side'; readonly values: EdgeValues<number> };

export interface Stroke {
  /**
   * Stable reference identifier for external systems (variable binding,
   * animations, component overrides). Generated lazily via generateId()
   * when first referenced externally. Not an entity identity — purely a
   * handle for referencing this specific stroke within the node's strokes array.
   */
  referenceId?: string;
  paint: Paint;
  weight: StrokeWeight;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
  /**
   * Dash pattern — an arbitrary array of alternating on/off arc-lengths (world
   * units, along the nominal silhouette). Absent or empty = a solid stroke.
   * Superset of the mainstream tool's `dashPattern` / Penpot's `strokeStyle` enum: `dashed`
   * ⇒ `[width*2, width]`, `dotted` ⇒ `[0, width*2]` with `dashCap: 'round'`.
   */
  dashPattern?: number[];
  /** Dash segment cap (default `'butt'`). */
  dashCap?: StrokeCap;
  /** Dash phase — offset into the pattern at the contour start (Skia `phase`, default 0). */
  dashOffset?: number;
}
