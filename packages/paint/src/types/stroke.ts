import type { SideValue } from '@repo/shared';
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
 * border). Generic distributed-value operations come from `@repo/shared`;
 * paint owns only stroke-specific semantics such as scalar reduction,
 * validation, parsing, and collapsing equal sides.
 *
 * `collapseStrokeWeight` folds an all-equal per-side weight back to uniform.
 */
export type StrokeWeight = SideValue<number>;

export interface Stroke {
  /**
   * The item's stable identity within its node's collection — what edits,
   * Token bindings, instance overrides and concurrent peers address this
   * stroke by, never its position. The document stores one on every item it
   * writes (minting it when absent); it is optional here because an item a
   * caller is about to write may not have one yet, and because documents
   * persisted before ids were mandatory hold items without one.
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
