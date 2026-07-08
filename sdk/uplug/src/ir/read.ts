import type { Hex, Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { CornerRadius, NodeId, NodeSnapshot } from './operation';

/**
 * The neutral RICH read model — the superset both Figma and Penpot map to.
 *
 * NEUTRAL by construction: like `paint.ts` / `stroke.ts` / `backends/glaze/surface.ts`,
 * there is deliberately NO `@repo/*` import here. `BlendMode` / `Effect` mirror
 * `@repo/paint`'s runtime shapes by STRUCTURE only, and the read superset mirrors
 * what BOTH `@figma/plugin-typings` and `@penpot/plugin-types` expose. Host-specific
 * getters that only one tool has (Figma `absoluteTransform` matrix, component /
 * instance metadata; Penpot `flipX` / `growType` / `blur`) are intentionally ABSENT,
 * so a façade reaching for one throws `Unimplemented` at the access site rather than
 * reading back a partial neutral value.
 */

/** The 16 CSS blend modes, lowercase — Penpot + glaze store this casing 1:1; Figma's UPPERCASE maps down. */
export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

/** Neutral effect kind — mirrors `@repo/paint`'s `EffectType` by structure. */
export type EffectType = 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';

/**
 * A neutral layer effect (shadow / blur). Mirrors `@repo/paint`'s `Effect` by
 * structure, but the color is a hex string (the SDK's neutral color vocabulary —
 * see `paint.ts`) rather than an RGBA object. `color` / `offset` / `spread` are
 * shadow-only; `blur` / `backgroundBlur` carry just `radius`.
 */
export interface Effect {
  type: EffectType;
  visible: boolean;
  color?: Hex;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
}

/** An axis-aligned rendered rectangle in page space (Figma `absoluteBoundingBox`, Penpot `bounds`). */
export interface RenderedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The RICH read snapshot — a strict SUPERSET of the scalar {@link NodeSnapshot}.
 * A host hydrates an existing node into this so a reading plugin sees REAL fills,
 * strokes, corner, effects, blend mode, and hierarchy (not only the bounded write
 * buffer). `characters` / `renderedBounds` are optional: only text nodes carry
 * `characters`, and a host may lack a measured bound.
 */
export interface RichNodeSnapshot extends NodeSnapshot {
  readonly fills: readonly Paint[];
  readonly strokes: readonly Stroke[];
  readonly cornerRadius: CornerRadius;
  readonly effects: readonly Effect[];
  readonly blendMode: BlendMode;
  /** Parent node id, or `null` for a root-level node. */
  readonly parentId: NodeId | null;
  /** Child node ids, back-to-front (bottommost first). Empty for a leaf. */
  readonly childrenIds: readonly NodeId[];
  /** Present ONLY on text nodes — the flattened plain-text content. */
  readonly characters?: string;
  /** The measured page-space rectangle, when the host can supply one. */
  readonly renderedBounds?: RenderedBounds;
}
