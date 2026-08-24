import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect, EffectType } from '../effect';
import type { BlendMode } from '../blendMode';
import type { Constraints } from '../constraints';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../flexLayout';
import type { LayoutGrid } from '../layoutGrid';
import type { CornerRadius, NodeId, NodeSnapshot } from './operation';

/**
 * The neutral RICH read model — the superset both Figma and Penpot map to.
 *
 * NEUTRAL by construction: like `paint.ts` / `stroke.ts` / `backends/crystal/surface.ts`,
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
 * Why a node the host holds is not in the readable set.
 *
 * Three distinct facts, kept apart because a reading tool says different things
 * about each — and all three are REPORTED, because a node that is neither in
 * `nodes` nor in `dropped` is a node the caller will never know it lost.
 */
export type DropReason =
  /** The neutral model has no kind for this node. */
  | 'UnsupportedNodeKind'
  /** Its container had none, so there is nothing to hold it. */
  | 'UnsupportedAncestor'
  /**
   * The node itself could not be read.
   *
   * NOT one value with no neutral reading — that is {@link UnreadableValue},
   * which leaves the node in `nodes` with the value absent and named. This is
   * the read of the NODE failing: a host getter that threw something other than
   * a typed capability refusal, so nothing here can say which part of the answer
   * is trustworthy. A node read half-way is not a node, and carrying it would
   * describe a document that does not exist.
   */
  | 'UnreadableProperty';

/**
 * A node the host holds but the neutral model cannot carry.
 *
 * A page read must not throw on the first unmappable node — a real document is
 * full of them — but it must not lose them silently either, or a reading tool
 * would quietly report a smaller document than the one in front of the user. So
 * the node is named by its HOST type and carried beside the readable ones, and
 * whoever consumes the snapshot decides what to say about it.
 *
 * A node whose kind maps but whose PAINT (or stroke, or effect, or blend mode)
 * has no neutral reading is NOT here: it is in `nodes`, with that one value
 * absent and named in {@link PageNodeSnapshot.unreadable}. The silent loss this
 * shape exists to prevent is a stripped value nobody is told about, and naming
 * it prevents that at the cost of one property rather than the whole element —
 * which matters because a refused value is ordinary. A frame carrying a radial
 * gradient, or a `LINEAR_BURN` blend, is a frame; dropping the node for it takes
 * the container and everything inside it away over one value nobody asked about.
 *
 * The example that made this rule was `PASS_THROUGH`, figma's default blend on
 * every frame and group, which used to be refused and so emptied every real
 * document. It is no longer refused (CRY-168 — it reads as `normal`, matching the
 * `.fig` importer), but the granularity it forced is right for every value that
 * still is.
 */
export interface DroppedNode {
  readonly id: NodeId;
  /** The host's own type word, verbatim (`'BOOLEAN_OPERATION'`, `'SLICE'`, …). */
  readonly hostKind: string;
  readonly name: string;
  readonly reason: DropReason;
  /** What refused, in the host's own words. */
  readonly detail: string;
}

/**
 * One value of a node the neutral model has no reading for.
 *
 * The node still crosses — a frame without its blend mode is still that frame —
 * so the loss is stated per PROPERTY rather than taken out on the element. It is
 * what makes an absent style field unambiguous: absent with no entry here means
 * "this node does not have that property", absent WITH one means "it has one and
 * we could not read it". Without the second, a stripped value would say the
 * first, which is false and silent at the same time.
 */
export interface UnreadableValue {
  /**
   * The field of {@link PageNodeSnapshot} that is therefore absent.
   *
   * Typed as a KEY of that snapshot rather than as a string, so a reader cannot
   * be told a value is missing under a name the shape does not have — the loss
   * would then be named and unfindable at the same time. It is not a second
   * closed list either: the names come from the one shape they describe, so a
   * field renamed there is a compile error here.
   */
  readonly property: keyof PageNodeSnapshot;
  /** What refused, in the host's own words. */
  readonly detail: string;
}

/**
 * One node in a page read: where it sits, and everything about it the neutral
 * model can carry.
 *
 * Wider than {@link NodeSnapshot} and narrower than {@link RichNodeSnapshot}. It
 * adds the two facts a page read is FOR — the parent and the position among
 * siblings — and it makes the style fields OPTIONAL, because a group has no
 * fills and a rectangle has no characters. Absent means "this node does not have
 * that property", UNLESS {@link unreadable} names it, in which case it means the
 * host has one with no neutral reading.
 *
 * It claims no capability the registry does not already carry: every field comes
 * off reads the host already performs for `hydrate` and for the neutral
 * paint / stroke / effect converters.
 */
export interface PageNodeSnapshot extends NodeSnapshot {
  /** Parent node id, or `null` for a direct child of the page. */
  readonly parentId: NodeId | null;
  /** Position among ALL its siblings, back-to-front (bottommost first). */
  readonly index: number;
  /** Child node ids, back-to-front. Empty for a leaf. */
  readonly childrenIds: readonly NodeId[];
  readonly fills?: readonly Paint[];
  readonly strokes?: readonly Stroke[];
  readonly cornerRadius?: CornerRadius;
  readonly effects?: readonly Effect[];
  readonly blendMode?: BlendMode;
  /** Present ONLY on text nodes — the flattened plain-text content. */
  readonly characters?: string;
  /**
   * Present ONLY on a container — whether it clips what overflows it.
   *
   * The registry has declared `node.clipContent` available on every host since
   * the SDK was written, and no read carried it, so a clipping frame crossed a
   * pairing as an unclipped one with nothing said. That is the third state the
   * fidelity rule has no name for: not carried and not cut.
   */
  readonly clipContent?: boolean;
  /**
   * How this node moves and stretches when its parent frame resizes.
   *
   * Reported on every node that has the notion rather than only when it is not
   * the default, for the same reason {@link isMask} is: a caller has to be able
   * to tell "pinned to the left" from "this reader does not know about
   * constraints", and the second reads as the first if the field is simply
   * absent.
   */
  readonly constraints?: Constraints;
  /**
   * Present ONLY on a container that CAN hold an auto layout. `null` means it
   * can and has none — figma's default frame — which is a different fact from
   * absent, and the difference is what lets a frame that STOPS being an
   * auto-layout container say so instead of freezing at its last layout.
   */
  readonly flexLayout?: FlexLayoutConfig | null;
  /**
   * Present ONLY on a node whose PARENT has an auto layout. Stated along the
   * primary and cross axes, which is why the parent's mode has to be known to
   * read it at all.
   *
   * ABSENT and not `null` when the parent has none, and the asymmetry with
   * {@link flexLayout} is deliberate. A container losing its layout is a change
   * that has to CROSS, so it needs a value. A child losing its flex-child config
   * is not a change anyone made to the child — it is what its parent losing a
   * layout looks like from down here — so it needs no value, and giving it one
   * would ask the far side to write a config against a parent that has no layout
   * to state it in.
   */
  readonly flexChild?: FlexChildLayoutConfig;
  /** Present ONLY on a frame-like node — its layout-grid overlay, possibly empty. */
  readonly layoutGrids?: readonly LayoutGrid[];
  /**
   * Whether this node masks its siblings.
   *
   * Read and reported even though NO host can be asked to honour it — the
   * registry's `node.isMask` row says so — precisely because it cannot. A mask
   * is a `RECTANGLE` like any other, so a reader that did not report the flag
   * would hand its caller a plain shape and say nothing, and the caller would
   * put a wrong document on the screen believing it right.
   */
  readonly isMask?: boolean;
  /**
   * Present ONLY on an instance — the id of the main component it instantiates
   * (on a host with variants, the specific variant), or `null` when the host
   * says the instance has none left.
   *
   * A reference and not a value, which is why it is here rather than among the
   * style fields: an instance without it is not an instance, it is a detached
   * copy — a different node with the same picture.
   */
  readonly mainComponentId?: NodeId | null;
  /**
   * Present ONLY on a variant component — its coordinates on the set's variant
   * axes, keyed by AXIS NAME.
   *
   * Keyed by name rather than by the host's own key deliberately, and this is
   * the one place the page read differs from {@link RichNodeSnapshot}: the two
   * hosts have no common key space (figma names an axis, crystal mints an id), so
   * a raw host key is meaningless to anyone but its host. The name is what the
   * designer typed and what both hosts can find the axis by.
   */
  readonly variantProperties?: Record<string, string>;
  /**
   * Present ONLY on an instance — its typed component-property values, keyed by
   * PROPERTY NAME, for the same reason as {@link variantProperties}.
   */
  readonly componentProperties?: Record<string, ComponentPropertyValue>;
  /**
   * The values of this node the read refused, each with the reason.
   *
   * ABSENT when nothing was refused, rather than an empty array, so the common
   * node carries no extra shape at all. Every entry names a field above that is
   * therefore absent — see {@link UnreadableValue}.
   */
  readonly unreadable?: readonly UnreadableValue[];
}

/**
 * What a page read returns: what it could carry, and what it could not.
 *
 * The two lists together are the whole answer. A caller that reads only `nodes`
 * sees a smaller document than the user does; a caller that reads both can say
 * exactly which elements are missing and why.
 */
export interface PageNodeRead {
  /** Parents before children. */
  readonly nodes: readonly PageNodeSnapshot[];
  /** Nodes the neutral model cannot carry — never silently absent. */
  readonly dropped: readonly DroppedNode[];
}

/**
 * The neutral PAGE read: one page's whole tree, parents before children.
 *
 * Deliberately the whole tree rather than the direct children: a reading tool
 * that has to walk depth itself would need a second read per node, and a page
 * read that is one call is what lets a client materialize once per connection
 * and patch from change events after that.
 */
export interface PageSnapshot extends PageNodeRead {
  /** The host's page identity. */
  readonly pageId: string;
  readonly name: string;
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
   * crystal's resolved axis coordinates). Absent on a plain node, so a façade
   * reaching for it there throws (never a silent empty map).
   */
  readonly variantProperties?: Record<string, string>;
  /**
   * Present ONLY on an instance node — the typed component properties (BOOLEAN /
   * TEXT / INSTANCE_SWAP, plus VARIANT), keyed by the property's stable host key
   * (Figma `instance.componentProperties`, crystal `componentProperties.values` ⊕ the
   * set's def types). Absent on a non-instance node.
   */
  readonly componentProperties?: Record<string, ComponentPropertyValue>;
}
