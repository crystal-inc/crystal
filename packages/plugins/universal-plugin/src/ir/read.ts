import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect, EffectType } from '../effect';
import type { BlendMode } from '../blendMode';
import type { CornerRadius, NodeId, NodeSnapshot } from './operation';

/**
 * The neutral RICH read model — the superset both Figma and Penpot map to.
 *
 * NEUTRAL by construction: like `paint.ts` / `stroke.ts` / `backends/glaze/surface.ts`,
 * there is deliberately NO `@repo/*` import here. `Effect` mirrors `@repo/paint`'s
 * runtime shape by STRUCTURE only (the neutral `BlendMode` vocabulary lives in its
 * own module, `../blendMode`), and the read superset mirrors what BOTH
 * `@figma/plugin-typings` and `@penpot/plugin-types` expose. Host-specific getters
 * that only one tool has (Figma `absoluteTransform` matrix, component / instance
 * metadata; Penpot `flipX` / `growType` / `blur`) are intentionally ABSENT, so a
 * façade reaching for one throws `Unimplemented` at the access site rather than
 * reading back a partial neutral value.
 */

/** Re-exported for consumers that reach the read model for the neutral blend-mode type (defined in `../blendMode`). */
export type { BlendMode };

/**
 * `Effect` / `EffectType` now live in `../effect` (hosted there so the core write
 * path — `set-effects` in `ir/operation.ts` — reaches them without an
 * `ir/read` → core layering smell, mirroring `../stroke`). Re-exported here so the
 * rich-read importers that reach for `Effect` from `ir/read` don't churn.
 */
export type { Effect, EffectType };

/** An axis-aligned rendered rectangle in page space (Figma `absoluteBoundingBox`, Penpot `bounds`). */
export interface RenderedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The neutral component-property kind — mirrors Figma's `ComponentPropertyType`
 * (`'VARIANT' | 'BOOLEAN' | 'TEXT' | 'INSTANCE_SWAP'`) by STRUCTURE, lowercased to
 * the SDK's neutral casing. `'slot'` (Figma-only) and `'color'` (a fig-kiwi-only
 * import kind) are intentionally absent — a façade reaching a snapshot carrying one
 * would surface it verbatim, but neither is authorable through the get/set surface.
 */
export type ComponentPropertyType = 'variant' | 'boolean' | 'text' | 'instanceSwap';

/**
 * One resolved component-property value on an instance — mirrors a Figma
 * `instance.componentProperties[name]` entry (`{ type, value }`) by structure.
 * `value` is a string for variant/text/instanceSwap, a boolean for boolean.
 */
export interface ComponentPropertyValue {
  readonly type: ComponentPropertyType;
  readonly value: string | boolean;
}

/**
 * A node the host holds but the neutral model has no kind for.
 *
 * A page read must not throw on the first unmappable node — a real document is
 * full of them — but it must not lose them silently either, or a reading tool
 * would quietly report a smaller document than the one in front of the user. So
 * the node is named by its HOST type and carried beside the readable ones, and
 * whoever consumes the snapshot decides what to say about it.
 */
export interface DroppedNode {
  readonly id: NodeId;
  /** The host's own type word, verbatim (`'BOOLEAN_OPERATION'`, `'SLICE'`, …). */
  readonly hostKind: string;
  readonly name: string;
}

/**
 * The neutral PAGE read: one page's direct children, by identity and placement.
 *
 * Deliberately SCALAR ({@link NodeSnapshot}, not {@link RichNodeSnapshot}) and
 * deliberately FLAT. This is the minimum a reading tool needs to say "that node
 * is there, at that place"; paint, depth and hierarchy are the rich read's job
 * and are reached per node through the R1 port when a caller wants them.
 *
 * It claims no capability the registry does not already carry: every field comes
 * off the same host reads `hydrate` performs, taken over a page's children
 * instead of an id list.
 */
export interface PageSnapshot {
  /** The host's page identity. */
  readonly pageId: string;
  readonly name: string;
  /** Direct children, back-to-front (bottommost first). */
  readonly nodes: readonly NodeSnapshot[];
  /** Children with no neutral kind — never silently absent. */
  readonly dropped: readonly DroppedNode[];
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
  /**
   * Present ONLY on a variant / instance node — the resolved VARIANT-axis values,
   * keyed by the property's stable host key (Figma `instance.variantProperties`,
   * glaze's resolved axis coordinates). Absent on a plain node, so a façade
   * reaching for it there throws (never a silent empty map).
   */
  readonly variantProperties?: Record<string, string>;
  /**
   * Present ONLY on an instance node — the typed component properties (BOOLEAN /
   * TEXT / INSTANCE_SWAP, plus VARIANT), keyed by the property's stable host key
   * (Figma `instance.componentProperties`, glaze `componentProperties.values` ⊕ the
   * set's def types). Absent on a non-instance node.
   */
  readonly componentProperties?: Record<string, ComponentPropertyValue>;
}
