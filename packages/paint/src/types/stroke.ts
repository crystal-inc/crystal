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

export interface Stroke {
  /**
   * Stable reference identifier for external systems (variable binding,
   * animations, component overrides). Generated lazily via generateId()
   * when first referenced externally. Not an entity identity — purely a
   * handle for referencing this specific stroke within the node's strokes array.
   */
  referenceId?: string;
  paint: Paint;
  width: number;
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
