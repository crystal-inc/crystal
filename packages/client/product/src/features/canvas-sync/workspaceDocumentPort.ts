/**
 * The workspace half of canvas sync: a `SyncDocumentPort` over a `WorkspaceDoc`.
 *
 * This is the one file where `@repo/canvas-sync` — which knows nothing about Yjs
 * — meets the document. It stays thin on purpose: the session already decided
 * WHAT to do, and this only has to do it the way the document expects.
 *
 * Two things it is careful about.
 *
 * **The neutral values are the SDK's, not ours.** Fills, strokes, effects and
 * corner radii cross the wire in `@crystal/universal-plugin`'s neutral shapes, and
 * the far side produces those same shapes from its own host. If this file
 * invented a second mapping, two readings of one red rectangle would differ,
 * every comparison would fail, and the two canvases would push the same fill at
 * each other forever. So it reuses the SDK's own crystal converter, in both
 * directions.
 *
 * **One incoming frame is one undo entry.** Everything lands through
 * `WorkspaceActionRunner`, the repository's single public labeled-action
 * boundary — an architecture invariant in `@repo/workspace` fails any writer
 * that opens `doc.atomic` directly.
 */

import {
  applyEditIntents,
  META,
  META_WORKSPACE_ID,
  META_WORKSPACE_NAME,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { removeNodesPreservingComponentInstances } from '@repo/workspace/operations';
import { componentPatchEditIntents, type EditIntent } from '@repo/engine/operations';
import { generateId } from '@repo/shared';
import {
  createInstanceNode,
  createNode,
  canAcceptChildInGraph,
  hasComponent,
  NODE_TYPES,
  readPlainText,
  setPlainTextOnYFragment,
  type BaseNode,
  type ChildrenComponent,
  type ComponentPropertyDef,
  type ComponentPropertyType,
  type ConstraintsComponent,
  type CornerRadius,
  type TransformComponent,
  type LayoutGrid as EngineLayoutGrid,
  type NodeType,
} from '@repo/engine/nodes';
import { DEFAULT_LAYOUT_CHILD_CONFIG, getNodeConstraints, type LayoutChildConfig } from '@repo/engine/layout';
import {
  findEnclosingComponentSet,
  generateVariantAxisId,
  type SceneGraphLike,
  type VariantAxis,
  type VariantAxisId,
} from '@repo/engine/scene';
import {
  assertValidFlexChildLayout,
  assertValidFlexLayout,
  nodeId as neutralNodeId,
  Unavailable,
  Unimplemented,
  validateOps,
  type Constraints,
  type LayoutGrid,
  type Operation,
} from '@crystal/universal-plugin';
import {
  crystalConverter,
  crystalRGBAToHex,
  crystalRichNodeToNeutral,
  hexToCrystalRGBA,
} from '@crystal/universal-plugin/crystal';
import { equalPaint, type Effect, type Fill, type Paint, type Stroke } from '@repo/paint';
import {
  baseNodeToCrystalRich,
  fromCrystalCorner,
  fromCrystalFill,
  fromCrystalPaint,
  fromCrystalStroke,
} from '@/features/plugin-host/core/crystalNodeBridge';
import { sameValue, type SyncProperty, type SyncPropertyBag, type SyncPropertyValue } from '@repo/canvas-sync/properties';
import { seatAfter, splitPageOperations } from '@repo/canvas-sync/reconcile';
import type {
  SyncDocumentCreated,
  SyncDocumentCreatedPage,
  SyncDocumentDrop,
  SyncDocumentFile,
  SyncDocumentNode,
  SyncDocumentOperation,
  SyncDocumentPage,
  SyncDocumentPageOperation,
  SyncDocumentPort,
  SyncDocumentRead,
  SyncDocumentUnreadableValue,
} from '@repo/canvas-sync/session';

/**
 * The capability-registry host profile a Crystal document is.
 *
 * Named here rather than at the call site because it is a fact about this port:
 * what it can do is what the registry's `crystal` column says it can do.
 */
export const CRYSTAL_CAPABILITY_HOST = 'crystal';

/**
 * Every node kind the engine and the SDK's neutral read model both name.
 *
 * They already agree word for word — `rect`, `ellipse`, `frame`, `text`, `line`,
 * `group`, … — so there is deliberately no translation table here. A kind the
 * capability registry cannot create never reaches this file: the boundary cut it
 * upstream, with a reason.
 */
const isNodeType = (kind: string): kind is NodeType => (NODE_TYPES as readonly string[]).includes(kind);

function requireAcceptingParent(
  graph: SceneGraphLike,
  parentId: string | null,
  child: BaseNode,
  verb: 'create' | 'place',
  requestedName?: string,
): void {
  if (parentId === null) return;
  const parent = graph.getNode(parentId);
  const childName = requestedName || child.name || child.id;
  if (parent === undefined) {
    throw new Error(`canvas sync cannot ${verb} "${childName}" under missing parent "${parentId}"`);
  }
  // A fresh node has not been attached yet, while component-set validation
  // deliberately recognises a variant as local only when its parent link names
  // that set. Validate the state the create is about to commit; an existing node
  // keeps its current parent so moving a foreign variant into another set still
  // refuses.
  const candidate = verb === 'create' ? { ...child, parentId } : child;
  if (!canAcceptChildInGraph(graph, parent, candidate)) {
    throw new Error(`canvas sync cannot ${verb} "${childName}" under "${parent.name || parent.id}"`);
  }
}

/**
 * The one scene-graph method the component writers need, named so they can be
 * read (and tested) without dragging the whole graph into their signature.
 */
type SceneComponentWriter = <K extends keyof BaseNode['components']>(
  nodeId: string,
  key: K,
  patch: Partial<NonNullable<BaseNode['components'][K]>>,
) => void;

/** A `@repo/paint` value seen as the JSON it already is. */
const asJson = (value: unknown): SyncPropertyValue => value as SyncPropertyValue;

/**
 * The empty answer for each typed component-property kind.
 *
 * Used only when a definition has to be minted for a value that arrived without
 * one — see the call site for why borrowing the value would be worse.
 *
 * A `Map` rather than the object literal itself, because the key is a `type`
 * that arrives inside a carried VALUE off the wire. `parsePropertyBag` checks a
 * bag's property NAMES against a closed vocabulary and deliberately does not
 * check the interior of a value, so `type` reaches this file as an arbitrary
 * string wearing `ComponentPropertyType`'s name. Indexing the literal with it
 * walks `Object.prototype`: `type: 'toString'` answers with a native
 * `Function`, every `=== undefined` guard passes, and the function is written
 * into a `componentPropertyDefs` `defaultValue` and COMMITTED to the
 * collaborative document, where it synchronizes to everyone who can open it.
 *
 * `satisfies` is kept on the literal the map is built from, so a fourth
 * `ComponentPropertyType` is still a compile error here until this says what
 * empty means for it.
 */
const EMPTY_DEFAULT: ReadonlyMap<string, string | boolean> = new Map(
  Object.entries({
    boolean: false,
    text: '',
    instanceSwap: '',
  } as const satisfies Record<ComponentPropertyType, string | boolean>),
);

/**
 * Does this variant get to be the set's default?
 *
 * A set is born naming no default — none of its variants exists yet — so the
 * first one to arrive claims it. A plain `??` would not do the job: the seed is
 * an empty string, which is not nullish, so the set would go on naming nothing
 * for ever and every reader of `defaultVariantId` would find a node that is not
 * there.
 */
const defaultVariantIdOf = (set: BaseNode, variant: BaseNode): boolean => {
  const named = set.components.componentSet?.defaultVariantId;
  return named === undefined || named === '' || named === variant.id;
};

/**
 * The neutral kind of a Crystal node.
 *
 * Crystal has no `component` node TYPE: a component set is a frame carrying the
 * `componentSet` marker, a variant is a frame carrying `componentVariant`, and
 * an instance is a frame carrying `instance`. Figma has three real node types.
 * The neutral vocabulary is the one both can be said in, so the marker is read
 * as the kind here — which is what a neutral model is for, and the alternative
 * would be telling the far side a component set is a frame.
 */
const neutralKind = (node: BaseNode): string => {
  if (hasComponent(node, 'componentSet')) return 'componentSet';
  if (hasComponent(node, 'componentVariant')) return 'component';
  if (hasComponent(node, 'instance')) return 'instance';
  return node.type;
};

/**
 * The set a variant or an instance belongs to, or `undefined`.
 *
 * The two cases are genuinely different, which is why one call cannot answer
 * both. A variant lives INSIDE its set, so the engine's own upward walk finds
 * it. An instance does not: it sits wherever it was placed and names its set
 * outright, so walking up from one would find whatever frame it happens to be
 * in and confidently return the wrong answer.
 */
const componentSetOf = (
  graph: { getNode(id: string): BaseNode | undefined },
  node: BaseNode,
): BaseNode | undefined => {
  const instance = node.components.instance;
  if (instance !== undefined) {
    const set = graph.getNode(instance.componentSetId);
    return set !== undefined && hasComponent(set, 'componentSet') ? set : undefined;
  }
  return findEnclosingComponentSet(node, (from) => {
    const parentId = from.parentId;
    return parentId === undefined || parentId === null ? null : (graph.getNode(parentId) ?? null);
  })?.set;
};

/**
 * A variant's coordinates, keyed by AXIS NAME.
 *
 * Crystal stores them against minted axis IDS, which mean nothing on the other
 * side of a pairing. The name is what the designer typed and what figma keys the
 * same fact by, so the name is what crosses.
 */
const variantPropertiesOf = (set: BaseNode | undefined, node: BaseNode): Record<string, string> | undefined => {
  const variant = node.components.componentVariant;
  // ABSENT means "not a variant". EMPTY means "a variant with no coordinates
  // yet". A node that reported neither could never be told the first coordinate
  // anyone set, because a property only one side reports is left alone.
  if (variant === undefined) return undefined;
  const coordinates = variant.coordinates;
  const axes = set?.components.componentSet?.variantAxes ?? [];
  // Accumulated into a `Map` and built in one `Object.fromEntries`, because the
  // KEY is an axis name a designer typed on the other side of the pairing —
  // `writeVariantProperties` mints an axis under whatever name arrived, so a
  // name is not this document's own word for anything. Assigning it into a plain
  // `{}` would invoke `Object.prototype`'s setter for `__proto__`: the
  // coordinate would leave the accumulator's own keys, `Object.entries` would
  // not yield it, and the variant would cross reporting one coordinate fewer
  // than it has — silently, which is the one thing a package built to keep two
  // documents saying the same thing must not do. `fromEntries` DEFINES each
  // member instead of assigning it, so the name crosses as the name.
  const named = new Map<string, string>();
  for (const axis of axes) {
    const value = coordinates[axis.id];
    if (value !== undefined) named.set(axis.name, value);
  }
  return Object.fromEntries(named);
};

/**
 * An instance's typed component-property values, keyed by property NAME, each
 * carrying the def's TYPE — see the property's own doc comment for why the type
 * travels beside the value.
 */
const componentPropertiesOf = (
  set: BaseNode | undefined,
  node: BaseNode,
): Record<string, { type: ComponentPropertyType; value: string | boolean }> | undefined => {
  // Same distinction as a variant's coordinates: every instance reports the map,
  // and an instance with nothing set reports an empty one.
  if (!hasComponent(node, 'instance')) return undefined;
  const values = node.components.componentProperties?.values ?? {};
  const definitions = set?.components.componentPropertyDefs?.definitions ?? [];
  // The same reasoning as a variant's coordinates, and one degree worse: the key
  // is a property name minted from whatever `writeComponentProperties` was told,
  // and the VALUE here is an object — so `named['__proto__'] = { type, value }`
  // genuinely replaces the accumulator's prototype rather than merely losing the
  // member. The property would then never cross, and a reconciler that never
  // hears about a property leaves it alone for ever.
  const named = new Map<string, { type: ComponentPropertyType; value: string | boolean }>();
  for (const definition of definitions) {
    const value = values[definition.id];
    if (value !== undefined) named.set(definition.name, { type: definition.type, value });
  }
  return Object.fromEntries(named);
};

/**
 * The frame-like kinds that carry a clip toggle and a layout-grid overlay.
 *
 * Crystal models a component, a variant and an instance as FRAMES carrying a
 * marker, so the engine type is the whole question here. It matches what the
 * far side reports: figma puts all three on `BaseFrameMixin`, which its
 * component kinds extend and its shapes do not.
 *
 * An auto layout is asked separately, by {@link holdsOwnFlexLayout}, because
 * that one is NOT true of all three.
 */
const isContainerType = (node: BaseNode): boolean => node.type === 'frame';

/**
 * The frame-like kinds that hold an auto layout OF THEIR OWN.
 *
 * Every container above, minus an instance — and the exclusion is the whole
 * reason this is a second question rather than one more clause in the first.
 * An instance's layout is its main component's, restated on the instance by the
 * host that renders it, so it is not a fact ABOUT the instance and the far side
 * refuses to be told it: `figmaFlexContainer` throws `Unavailable` for an
 * `INSTANCE` before it ever looks at the value, and figma's own read reports
 * `undefined` there for exactly this reason.
 *
 * Reporting one anyway is not a cosmetic disagreement. Crystal's instance IS a
 * frame — `createInstanceNode` builds one — so this side answered `flexLayout:
 * null`, meaning "can hold a layout, has none". `null` is a VALUE, so it is
 * picked and applied, and the refusal lands on the `set-flex-layout` that
 * carries it. A create and its properties are one operation, so the piecewise
 * retry cannot rescue it either: the instance's own piece refuses identically on
 * every pass until the attempt cap latches it abandoned, and an instance drawn
 * in Crystal never reaches figma at all.
 *
 * Asked in the NEUTRAL vocabulary rather than off the engine marker, because
 * the answer is only worth anything held beside the far side's — and the far
 * side has an `INSTANCE` node type where Crystal has a frame wearing a marker.
 * `neutralKind` is the one place those two are made the same word.
 */
const holdsOwnFlexLayout = (node: BaseNode): boolean =>
  isContainerType(node) && neutralKind(node) !== 'instance';

/*
 * `isContainerType` is narrower than the engine allows, and safely so ONLY
 * because of a fact elsewhere. Crystal permits a `children` component — and so a
 * clip toggle and a layout — on a `group` and a `section` too, but neither kind
 * crosses: `node.create.group` and `node.create.section` have no registry row,
 * so the boundary cuts both and this read never sees one. The `TODO: Carry
 * groups` in `@repo/canvas-sync`'s cut list is therefore the edit that would
 * turn a laid-out group into a new silent gap here — named so it is found from
 * either end.
 */

/**
 * A node's per-axis constraints, read through the engine's OWN accessor.
 *
 * `getNodeConstraints` already answers this, defaults included; restating the
 * default here would be a third copy of it (the SDK has one too, as
 * `DEFAULT_CONSTRAINTS`) and the three would be free to disagree about what an
 * unconstrained node is.
 *
 * Reported on every node rather than only where the component exists, because
 * the far side reports them on every node: figma's `ConstraintMixin` is on every
 * scene node and its default IS `MIN`/`MIN`. A side that answered "absent" would
 * have the reconciler leave the property alone — a property only one side
 * reports is not carried — and a designer pinning an element in figma would
 * watch it never cross.
 */
const constraintsOf = (node: BaseNode): Constraints => getNodeConstraints(node);

/**
 * Crystal's own layout config, in the neutral one.
 *
 * Crystal's `LayoutConfig` is a strict SUPERSET: it carries a `wrap`, and the
 * neutral {@link FlexLayoutConfig} is a canonical no-wrap container. A wrapping
 * layout therefore has no neutral reading, and reading it flat would put a
 * visibly different document on the other canvas — so it is REFUSED, by name,
 * and the node crosses without its layout.
 */
const neutralFlexLayout = (layout: NonNullable<ChildrenComponent['layout']>): SyncPropertyValue => {
  if (layout.wrap === true) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      CRYSTAL_CAPABILITY_HOST,
      'the neutral flex model is a canonical no-wrap container, so a wrapping auto layout has no neutral reading',
    );
  }
  return {
    mode: layout.mode,
    primaryAxisAlign: layout.primaryAxisAlign,
    crossAxisAlign: layout.crossAxisAlign,
    paddingTop: layout.paddingTop,
    paddingRight: layout.paddingRight,
    paddingBottom: layout.paddingBottom,
    paddingLeft: layout.paddingLeft,
    gap: layout.gap,
    itemReverseZIndex: layout.itemReverseZIndex,
    widthSizing: layout.widthSizing,
    heightSizing: layout.heightSizing,
  };
};

/**
 * Crystal's own per-child layout, in the neutral one.
 *
 * Superset again, and for the same reason: Crystal carries an `alignSelf`
 * override the neutral child config has no field for. Opting one child out of
 * its row's alignment is a visible design decision, so it is refused by name
 * rather than dropped on the way past.
 */
const neutralFlexChild = (child: LayoutChildConfig): SyncPropertyValue => {
  if (child.alignSelf !== undefined) {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      CRYSTAL_CAPABILITY_HOST,
      'the neutral flex-child model has no per-child cross-axis override, so an alignSelf has no neutral reading',
    );
  }
  return {
    sizingAlongPrimary: child.sizingAlongPrimary,
    sizingAlongCross: child.sizingAlongCross,
    isAbsolute: child.isAbsolute,
    ...(child.primaryGrow === undefined ? {} : { primaryGrow: child.primaryGrow }),
    ...(child.minWidth === undefined ? {} : { minWidth: child.minWidth }),
    ...(child.maxWidth === undefined ? {} : { maxWidth: child.maxWidth }),
    ...(child.minHeight === undefined ? {} : { minHeight: child.minHeight }),
    ...(child.maxHeight === undefined ? {} : { maxHeight: child.maxHeight }),
  };
};

/**
 * Crystal's layout grids in the neutral ones, and back.
 *
 * The two models agree field for field except the colour: the neutral grid
 * carries a CSS hex and Crystal carries an `RGBA`. The conversion comes from the
 * SDK rather than being written here, for the reason this file's header gives
 * about fills — two answers to "what colour is this band" would make every
 * comparison across the boundary fail.
 */
const neutralGrids = (grids: readonly EngineLayoutGrid[]): SyncPropertyValue =>
  grids.map((grid) => ({
    pattern: grid.pattern,
    visible: grid.visible,
    color: crystalRGBAToHex(grid.color),
    count: grid.count,
    size: grid.size,
    gutter: grid.gutter,
    margin: grid.margin,
    alignment: grid.alignment,
  })) as SyncPropertyValue;

const engineGrids = (value: SyncPropertyValue): EngineLayoutGrid[] =>
  (value as unknown as readonly LayoutGrid[]).map((grid) => ({
    pattern: grid.pattern,
    visible: grid.visible,
    color: hexToCrystalRGBA(grid.color),
    count: grid.count,
    size: grid.size,
    gutter: grid.gutter,
    margin: grid.margin,
    alignment: grid.alignment,
  }));

/**
 * One node as it is being DRAWN right now, rather than as the document holds it.
 *
 * Handed back by {@link LiveGestureSource.capture} for the duration of one read
 * pass, so every node in that pass is projected through the same gesture frame.
 */
export type LiveGestureProjector = (graph: SceneGraphLike, node: BaseNode) => BaseNode;

/**
 * The gesture the person on THIS machine is making right now.
 *
 * Canvas sync needs it because a gesture in Crystal does not touch the document
 * at all: a drag previews outside it and commits once when the pointer comes up.
 * A port that only watched the document would therefore have nothing to say for
 * the whole length of a drag and then everything at once — which is exactly the
 * jump this exists to replace with a follow.
 *
 * Stated as an interface the port is HANDED rather than as a call into the
 * renderer, for two reasons. The narrow one is that a test can drive a gesture
 * without a canvas. The wider one is that the renderer's presence model is not
 * canvas sync's to understand: what is projected, and how the several kinds of
 * gesture encode their coordinates, is decided by one function over there, and a
 * second reading of it here would be a copy free to drift.
 *
 * OPTIONAL, and a port built without one simply never reports a live phase: a
 * pairing then behaves exactly as it did before gestures were carried, which is
 * what makes the absence honest rather than broken.
 */
export interface LiveGestureSource {
  /**
   * The gesture in flight, as a projector, or `null` when the hand is still.
   *
   * Called ONCE per read pass. The frame it captures has to be the same for
   * every node in that pass, or a page would be reported half from one moment
   * of a drag and half from the next.
   */
  capture(): LiveGestureProjector | null;
  /** Called whenever the gesture moves, begins, or ends. */
  subscribe(listener: () => void): () => void;
}

export interface WorkspaceDocumentPortOptions {
  readonly doc: WorkspaceDoc;
  readonly liveGesture?: LiveGestureSource;
}


/**
 * What this workspace IS and what it is called, read the way the rest of the
 * product reads it.
 *
 * Through `@repo/workspace`'s own key constants, because `workspaceRoots.ts`
 * calls itself the single source of truth for those names and three string
 * literals here would make that false. (`features/workspace-surface/reads/
 * workspace.ts` still spells them out; routing it through the same constants is
 * a cheap follow-up this ticket does not reach.)
 *
 * The IDENTITY matters more here than anywhere else, and `doc.id` is not it:
 * that is whatever the caller passed when it OPENED the document, while `meta`
 * holds what the document was CREATED as and travels with its updates. A pairing
 * is filed under this id, so a document reopened under a different handle would
 * otherwise find no pairing and adopt one side again — rebuilding every page
 * that did not need rebuilding. `doc.id` remains the fallback for a document
 * whose meta predates the key.
 */
const workspaceIdentity = (doc: WorkspaceDoc): SyncDocumentFile => {
  const meta = doc.ydoc.getMap<unknown>(META);
  const id = meta.get(META_WORKSPACE_ID);
  const name = meta.get(META_WORKSPACE_NAME);
  return {
    id: typeof id === 'string' && id !== '' ? id : doc.id,
    name: typeof name === 'string' ? name : 'Untitled',
  };
};

/**
 * The absolute index that puts a node immediately after a named sibling.
 *
 * An operation names a NEIGHBOUR rather than a number because the two pages do
 * not have the same children — content the boundary cut exists on one side only
 * — so an index counted over there would land somewhere else here and shove
 * everything behind it along. Resolving locally moves nothing but the node.
 *
 * `null` means "first": there is no carried sibling to sit after.
 */
function indexAfter(
  graph: { getChildIds(parentId: string | null): readonly string[] },
  parentId: string | null,
  after: string | null,
): number {
  if (after === null) return 0;
  const at = graph.getChildIds(parentId).indexOf(after);
  return at < 0 ? 0 : at + 1;
}

/**
 * The geometry a node is BORN with, taken from a create operation's bag.
 *
 * The five keys are literals written here, so nothing off the wire ever chooses
 * one — but the accumulator is still a `Map` built into an object at the end,
 * because "the keys happen to be literals today" is a fact about this loop
 * rather than about the shape, and the next property added to the list would
 * inherit the safety by accident instead of by construction.
 */
const transformFrom = (properties: SyncPropertyBag): Record<string, number> => {
  const transform = new Map<string, number>();
  for (const property of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    const value = properties[property];
    if (typeof value === 'number') transform.set(property, value);
  }
  return Object.fromEntries(transform);
};

/** Geometry is set at birth, so a create must not re-state it afterwards. */
const GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rotation']);

/**
 * The properties a LIVE tick may write into the document, and the whole of them.
 *
 * A gesture is a drag, a resize, a rotate — a change of where an element IS —
 * and this is that change. Everything else an incoming frame can carry waits for
 * the settle, and waiting costs nothing: outstanding work is derived from state
 * on every pass, so a property that is not previewed is applied in full a
 * quarter of a second later, by the tracked write that also gives it an undo
 * entry.
 *
 * The restriction earns its keep by making the preview REVERSIBLE, which is what
 * makes the settle's entry span the whole gesture rather than its last tick. A
 * transform can be put back because the value that was there is a value; a
 * created node cannot be un-created faithfully, and a deleted one cannot be
 * brought back at all. There is no such thing as half of either, and neither is
 * something a pointer does while it is still down.
 *
 * It is {@link GEOMETRY} under a second name rather than a second list. The two
 * questions genuinely differ — that one is "which properties are born with the
 * node instead of written onto it afterwards", this one is "which may a preview
 * write" — and they happen to have the same answer today, so saying it once and
 * naming why is what keeps them from drifting into two half-maintained lists.
 */
const LIVE_PROPERTIES: ReadonlySet<string> = GEOMETRY;

/**
 * The node a create operation asks for, in Crystal's own terms.
 *
 * The three component kinds are FRAMES carrying a marker — that is Crystal's
 * model, and the read above turns the marker back into the neutral kind. A
 * component set is born with no variant axes and an instance is born bound,
 * because an instance that had to be pointed at its component afterwards would
 * exist, briefly, as an instance of nothing.
 */
function bornAs(
  operation: Extract<SyncDocumentOperation, { kind: 'create' }>,
  transform: Record<string, number>,
  componentId: string | null,
  graph: { getNode(id: string): BaseNode | undefined; getParent(id: string): BaseNode | null },
): BaseNode {
  switch (operation.nodeKind) {
    case 'componentSet': {
      // NOT `applyComponentSetWrap`: that helper flags a (set, variant) PAIR,
      // and here the set arrives before any variant exists — the wire sends
      // parents before children. The variant half of the same flag set is
      // applied when each variant arrives, in the `component` case below.
      const node = createNode('frame', { transform });
      // `defaultVariantId` names a variant that does not exist yet; the first
      // variant to arrive claims it (see `writeVariantProperties`).
      node.components.componentSet = { defaultVariantId: '', variantAxes: [] };
      node.components.children = { ...node.components.children, clipContent: false };
      return node;
    }
    case 'component': {
      const node = createNode('frame', { transform });
      node.components.componentVariant = { coordinates: {} };
      return node;
    }
    case 'instance': {
      if (componentId === null) {
        throw new Error('canvas sync cannot create an instance of no component');
      }
      const variant = graph.getNode(componentId);
      const set = variant === undefined ? null : graph.getParent(componentId);
      if (variant === undefined || set === null || !hasComponent(set, 'componentSet')) {
        throw new Error(`canvas sync cannot make an instance of "${componentId}": it is not a variant of any set`);
      }
      // An instance is born the size of the variant unless the far side said
      // otherwise. Geometry is set at BIRTH and never re-stated, so a default
      // guessed here would persist until somebody happened to resize it.
      const from = variant.components.transform;
      return createInstanceNode({
        componentSetId: set.id,
        variantId: componentId,
        transform: {
          x: transform.x ?? 0,
          y: transform.y ?? 0,
          width: transform.width ?? from.width,
          height: transform.height ?? from.height,
          rotation: transform.rotation ?? 0,
        },
      });
    }
    default:
      if (!isNodeType(operation.nodeKind)) {
        throw new Error(`canvas sync cannot create a "${operation.nodeKind}"`);
      }
      return createNode(operation.nodeKind, { transform });
  }
}

export function createWorkspaceDocumentPort(options: WorkspaceDocumentPortOptions): SyncDocumentPort {
  const { doc } = options;
  const runner = new WorkspaceActionRunner(doc);

  /**
   * What every node this port has PREVIEWED looked like before the preview.
   *
   * The whole of what makes a foreign gesture one undo entry rather than none.
   * Live ticks land through the document's untracked channel, so they never
   * reach the undo stack — but they DO move the document, and a tracked write
   * afterwards would record only the difference between the last tick and the
   * end. Undo would then leave the element half-dragged, which is worse than
   * either extreme.
   *
   * So the value that was there before the FIRST tick touched a node is kept,
   * and put back — untracked, so the restore leaves no entry either — the
   * instant before the tracked write runs. The stack item that write produces
   * therefore spans the whole gesture: from where the element was when the far
   * side picked it up, to where it was put down.
   *
   * Keyed by node id and holding the page it was on, because a preview outlives
   * several passes and the pages can be walked again by then.
   */
  const previewed = new Map<string, { readonly pageId: string; readonly transform: TransformComponent }>();

  /** The page holding one node, or `null` when no page does. */
  const pageHolding = (nodeId: string): NonNullable<ReturnType<WorkspaceDoc['getPage']>> | null => {
    for (const page of doc.getPages()) {
      if (page.sceneGraph.getNode(nodeId) !== undefined) return page;
    }
    return null;
  };

  /**
   * Put every preview back, in the document's untracked channel.
   *
   * One transaction for the lot: the restore is bookkeeping rather than an
   * action, and splitting it would let a node be restored while another was
   * still previewed if anything threw between them.
   *
   * A node that has gone since it was previewed is skipped rather than
   * recreated. Its deletion crossed as an operation of its own and is the newer
   * fact; putting a transform back onto a node nobody holds would be answering
   * a question nobody asked.
   */
  const revertPreviews = (): void => {
    if (previewed.size === 0) return;
    const outstanding = [...previewed];
    previewed.clear();
    doc.ephemeralLive(() => {
      for (const [nodeId, held] of outstanding) {
        const page = doc.getPage(held.pageId) ?? pageHolding(nodeId);
        if (page === undefined || page === null) continue;
        if (page.sceneGraph.getNode(nodeId) === undefined) continue;
        page.sceneGraph.updateComponent(nodeId, 'transform', held.transform);
      }
    });
  };

  /**
   * Apply the part of a frame that a gesture tick is allowed to apply.
   *
   * Untracked, so a two-second drag on the far side costs this document's undo
   * stack nothing at all, and narrow — see {@link LIVE_PROPERTIES} — so every
   * one of these writes can be taken back by {@link revertPreviews}.
   */
  const applyLive = (operations: readonly SyncDocumentOperation[]): void => {
    doc.ephemeralLive(() => {
      for (const operation of operations) {
        if (operation.kind !== 'update') continue;
        const page = pageHolding(operation.nodeId);
        if (page === null) continue;
        const node = page.sceneGraph.getNode(operation.nodeId);
        if (node === undefined) continue;
        const transform = node.components.transform as unknown as Record<string, number>;
        // A `Map`, for the reason `transformFrom` states: every key that reaches
        // it has passed `LIVE_PROPERTIES.has(property)` — a `Set` — so nothing
        // hostile gets in today, and the accumulator should not depend on the
        // reader noticing that the gate is four lines below it.
        const patch = new Map<string, number>();
        for (const [property, value] of Object.entries(operation.properties)) {
          if (!LIVE_PROPERTIES.has(property) || typeof value !== 'number') continue;
          // Only what actually DIFFERS, and TOLERANTLY — this is a termination
          // condition rather than a saving, and the tolerance is the whole of
          // why it works.
          //
          // A preview is hidden from `read()`, so the reconciler derives the
          // same operation on every pass for as long as the gesture lasts.
          // Writing it again would move the document again, which the session
          // hears, which starts another pass — for ever. And exact comparison
          // does not stop it: this document normalizes geometry, so a written
          // `29.9999979` reads back as `30` and no value ever equals itself.
          // That is the same fact the echo filter exists for, so it is answered
          // by the same table rather than by a second opinion about it.
          if (!sameValue(property as SyncProperty, transform[property] ?? null, value)) patch.set(property, value);
        }
        if (patch.size === 0) continue;
        // Captured on the FIRST touch and never again: what has to be put back
        // is where the element was when the gesture started, not where the
        // previous tick left it.
        if (!previewed.has(operation.nodeId)) {
          previewed.set(operation.nodeId, { pageId: page.id, transform: { ...node.components.transform } });
        }
        // Written straight to the component rather than through the semantic
        // edit path the settle uses. That path plans against a mutation
        // capability only a tracked action can hand out, and a preview has no
        // action to be inside — so what a tick shows is the element itself
        // moving, and what the settle applies is the same movement planned
        // properly, over a document put back to where it started. The two agree
        // on every node the product lets a person drag; where they would not —
        // a layer inside a component, whose instances the planned write also
        // moves — the tick shows one element following and the settle a quarter
        // of a second later shows them all.
        page.sceneGraph.updateComponent(
          operation.nodeId,
          'transform',
          Object.fromEntries(patch) as Partial<TransformComponent>,
        );
      }
    });
  };

  /**
   * One engine node in the SDK's neutral vocabulary.
   *
   * It goes through `crystalRichNodeToNeutral` — the SAME function the SDK's crystal
   * backend uses — rather than a mapping of its own, because the values have to
   * be identical to the ones the far side produces or nothing will ever compare
   * equal.
   */
  const propertiesOf = (
    node: BaseNode,
    set: BaseNode | undefined,
    parent: BaseNode | null,
    refuse: (property: string, cause: unknown) => void,
  ): SyncPropertyBag => {
    const components = node.components;
    // `baseNodeToCrystalRich` is the host binding the plugin host already uses;
    // `crystalRichNodeToNeutral` is the SDK's own read. Between them the values
    // are byte-for-byte what the far side of a pairing produces from its host,
    // which is what makes a comparison across the boundary mean anything.
    const rich = baseNodeToCrystalRich(node, []);
    const variantProperties = variantPropertiesOf(set, node);
    const componentProperties = componentPropertiesOf(set, node);

    /**
     * Read one value, or record why this side has no neutral reading of it.
     *
     * ONE mechanism, rather than a special case at whichever call happens to
     * refuse today — the same shape the SDK's figma adapter uses, and for the
     * same reason. What goes through it is what CAN refuse: the three paint
     * collections and the three new layout reads. A typed refusal from anywhere
     * else in `crystalRichNodeToNeutral` still drops the node, which is correct
     * but is a gap rather than a decision — the value that started refusing
     * would want a `readable` of its own.
     */
    const readable = <T>(property: string, read: () => T): T | undefined => {
      try {
        return read();
      } catch (cause) {
        // Anything that is NOT a typed capability refusal says nothing about
        // which part of this read is trustworthy, so it must still reach the
        // node-level catch and drop the node.
        if (!(cause instanceof Unavailable || cause instanceof Unimplemented)) throw cause;
        refuse(property, cause);
        return undefined;
      }
    };

    /**
     * The node in the neutral model, read the SAME way every time and asked one
     * value at a time only when it has to be.
     *
     * The ordinary path is ONE read of the whole node: nothing refuses on almost
     * every node, and three extra conversions per node per pass would be paid by
     * every page for the sake of the rare one. When something DOES refuse — an
     * angular gradient has no neutral paint, and `convertPaintToNeutral` says so
     * with a typed `Unavailable` — the read is narrowed: the scalars are taken
     * from a node with all three collections emptied, and each collection is
     * then asked on its own, so the refusal costs the ONE value that produced it.
     *
     * It is still one mapping. Each of these calls is the same SDK function on a
     * different slice of the same node, not a second reading of any of them.
     */
    const isolating = (keep: 'none' | 'fills' | 'strokes' | 'effects') =>
      crystalRichNodeToNeutral({
        ...rich,
        fills: keep === 'fills' ? rich.fills : [],
        strokes: keep === 'strokes' ? rich.strokes : [],
        effects: keep === 'effects' ? rich.effects : [],
      });

    let neutral: Read;
    /**
     * The three collections, each `undefined` when this read refused it.
     *
     * `undefined` and not `[]`, because the difference is the whole point: an
     * empty list says "this node has no fills", which is FALSE about a node
     * whose one fill is an angular gradient. Absent, with the loss named beside
     * it, is the only honest answer.
     */
    type Read = ReturnType<typeof crystalRichNodeToNeutral>;
    let styled: {
      fills: Read['fills'] | undefined;
      strokes: Read['strokes'] | undefined;
      effects: Read['effects'] | undefined;
    };
    try {
      neutral = crystalRichNodeToNeutral(rich);
      styled = { fills: neutral.fills, strokes: neutral.strokes, effects: neutral.effects };
    } catch (cause) {
      // Not a typed capability refusal: nothing here can say which part of the
      // answer is trustworthy, so the NODE fails and the caller drops it.
      if (!(cause instanceof Unavailable || cause instanceof Unimplemented)) throw cause;
      neutral = isolating('none');
      styled = {
        fills: readable('fills', () => isolating('fills').fills),
        strokes: readable('strokes', () => isolating('strokes').strokes),
        effects: readable('effects', () => isolating('effects').effects),
      };
    }

    const container = isContainerType(node);
    const layout = components.children?.layout ?? null;
    // A child's config is stated along its PARENT's axes, so it is meaningless —
    // and unreadable — without a parent that has a layout. Absent is the honest
    // answer there, not `null`: nothing has been lost, the parent simply has no
    // flow for this node to sit in.
    const parentLayout = parent === null ? null : (parent.components.children?.layout ?? null);
    const flexLayout = !holdsOwnFlexLayout(node)
      ? undefined
      : readable('flexLayout', () => (layout === null ? null : neutralFlexLayout(layout)));
    // Reported for EVERY child of a laid-out parent, defaulting to the engine's
    // own canonical default when the node has not been given one yet — for the
    // same reason constraints are: the far side reports one on every such child,
    // and a side that answered "absent" would have the reconciler leave the
    // property alone, so a designer setting a child to FILL in figma would watch
    // it never cross.
    const flexChild =
      parentLayout === null
        ? undefined
        : readable('flexChild', () => neutralFlexChild(components.layoutChild ?? DEFAULT_LAYOUT_CHILD_CONFIG));
    const layoutGrids = !container
      ? undefined
      : readable('layoutGrids', () => neutralGrids(components.layoutGrids?.grids ?? []));

    return {
      x: neutral.x,
      y: neutral.y,
      width: neutral.width,
      height: neutral.height,
      rotation: neutral.rotation,
      name: neutral.name,
      opacity: neutral.opacity,
      visible: neutral.visible,
      locked: neutral.locked,
      blendMode: neutral.blendMode,
      // Absent when this node HAS none, which is a different fact from "it is
      // empty" and the one the reconciler needs — and absent again when it has
      // some this read could not describe, the second named in `unreadable`,
      // which is what keeps those two apart.
      ...(components.fills === undefined || styled.fills === undefined ? {} : { fills: asJson(styled.fills) }),
      ...(components.strokes === undefined || styled.strokes === undefined
        ? {}
        : { strokes: asJson(styled.strokes) }),
      ...(components.effects === undefined || styled.effects === undefined
        ? {}
        : { effects: asJson(styled.effects) }),
      ...(components.cornerRadius === undefined ? {} : { cornerRadius: asJson(neutral.cornerRadius) }),
      ...(components.text === undefined ? {} : { characters: readPlainText(components.text.doc) }),
      // Only a container has a clip toggle or a grid overlay — a rectangle
      // neither clips nor fails to clip, and reporting `false` would ask the far
      // side to turn off a switch it does not have.
      ...(container ? { clipContent: components.children?.clipContent ?? false } : {}),
      // Constraints are reported on EVERY node, defaulting to the neutral
      // default when this node carries no component. Figma reports them on every
      // scene node, so a side that stayed quiet here would leave the property
      // compared on nothing — and a designer pinning an element in figma would
      // watch it never cross.
      constraints: asJson(constraintsOf(node)),
      ...(layoutGrids === undefined ? {} : { layoutGrids }),
      // `null` is a VALUE: this container can hold a layout and has none. It is
      // what lets a frame that stopped being an auto-layout container say so.
      ...(flexLayout === undefined ? {} : { flexLayout }),
      ...(flexChild === undefined ? {} : { flexChild }),
      // Absent on a node that is not a variant / not an instance — which is a
      // different fact from an empty map, and the one the reconciler needs.
      ...(variantProperties === undefined ? {} : { variantProperties: asJson(variantProperties) }),
      ...(componentProperties === undefined ? {} : { componentProperties: asJson(componentProperties) }),
    };
  };

  /**
   * Put a variant's coordinates on its set's axes, by AXIS NAME.
   *
   * The set is where an axis lives, so an axis the set has never heard of is
   * MINTED here rather than refused: the coordinate arrived from a page that
   * genuinely has that axis, and a variant whose value had nowhere to live would
   * be a variant that crossed and meant nothing. Minting uses Crystal's own
   * variant model — nothing about the shape of a design system is invented.
   */
  const writeVariantProperties = (
    graph: { getNode(id: string): BaseNode | undefined; updateComponent: SceneComponentWriter },
    set: BaseNode,
    node: BaseNode,
    named: Record<string, string>,
  ): void => {
    const axes: VariantAxis[] = [...(set.components.componentSet?.variantAxes ?? [])];
    const coordinates: Record<VariantAxisId, string> = { ...(node.components.componentVariant?.coordinates ?? {}) };

    // An axis's DEFAULT is what the set's default variant sits at — a fact about
    // the set, not about whichever variant happened to arrive first. So it is
    // taken from this variant only while this variant IS the default one, and
    // an axis minted by any other variant takes that variant's value until the
    // default arrives and corrects it.
    const claims = defaultVariantIdOf(set, node);

    for (const [name, value] of Object.entries(named)) {
      const at = axes.findIndex((candidate) => candidate.name === name);
      if (at === -1) {
        // A brand-new axis has exactly one known value, and it is this one — the
        // set's default variant cannot have a value on an axis that did not
        // exist a moment ago. So it stands as the default until the default
        // variant carries this axis, and the `claims` branch below corrects it.
        // On a well-formed set that always happens: every variant has a
        // coordinate on every axis.
        axes.push({ id: generateVariantAxisId(), name, values: [value], defaultValue: value });
      } else {
        const axis = axes[at]!;
        axes[at] = {
          ...axis,
          values: axis.values.includes(value) ? axis.values : [...axis.values, value],
          ...(claims ? { defaultValue: value } : {}),
        };
      }
      coordinates[axes.find((candidate) => candidate.name === name)!.id] = value;
    }

    // A set is born naming no default variant — none exists yet — so the first
    // variant to arrive claims it. `??` would not do: the seed is an empty
    // string, which is not nullish, and the set would name nothing for ever.
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: claims ? node.id : set.components.componentSet!.defaultVariantId,
      variantAxes: axes,
    });
    graph.updateComponent(node.id, 'componentVariant', { coordinates });
  };

  /**
   * Put an instance's typed component-property values on it, by property NAME.
   *
   * A def the set does not have is minted, with the TYPE the value carried —
   * which is exactly why the type travels beside the value. Guessing it from the
   * value would file an instance-swap target as a piece of text, and the
   * instance would then look configured and behave wrongly.
   */
  const writeComponentProperties = (
    graph: { updateComponent: SceneComponentWriter },
    set: BaseNode,
    node: BaseNode,
    named: Record<string, { type: ComponentPropertyType; value: string | boolean }>,
  ): void => {
    const definitions: ComponentPropertyDef[] = [...(set.components.componentPropertyDefs?.definitions ?? [])];
    // A `Map`, then one `Object.fromEntries` at the write. The keys here are
    // definition IDS this document minted, so nothing hostile reaches them —
    // but an accumulator that a wire-driven loop writes into is the shape this
    // whole class of defect has, and the next key added to it should not have
    // to be re-argued about.
    const values = new Map<string, string | boolean>(Object.entries(node.components.componentProperties?.values ?? {}));

    for (const [name, entry] of Object.entries(named)) {
      let definition = definitions.find((candidate) => candidate.name === name);
      if (definition === undefined) {
        // The type is checked HERE rather than trusted, because it is the one
        // piece of this value that becomes part of the document's own model.
        // It wears `ComponentPropertyType` through a cast at the call site and
        // nothing on the way in checks it: the frame parser gates a bag's
        // property NAMES and deliberately leaves a value's interior alone. An
        // unchecked word would be written into `componentPropertyDefs` as a
        // kind Crystal has no reading for, and — before this lookup was a
        // `Map` — `'toString'` would have taken a native `Function` out of
        // `Object.prototype` and committed THAT as the definition's default.
        // Refusing whole is this port's rule for a value it cannot model (see
        // the cross-page `place` case): a write that looked like it worked
        // while filing a fabricated kind is the outcome worth avoiding.
        const emptyDefault = EMPTY_DEFAULT.get(entry.type);
        if (emptyDefault === undefined) {
          throw new Error(`canvas sync cannot mint a component property definition of type "${String(entry.type)}"`);
        }
        // The DEFINITION does not cross — `node.componentPropertyDefs` says so,
        // and the pairing names that loss once. What arrives is one instance's
        // OVERRIDE, and an override is not evidence of what the component's
        // default is. So the minted definition takes an empty default for its
        // type rather than borrowing this instance's value and passing a guess
        // off as the component's own answer.
        definition = { id: generateId(), name, type: entry.type, defaultValue: emptyDefault };
        definitions.push(definition);
      }
      values.set(definition.id, entry.value);
    }

    graph.updateComponent(set.id, 'componentPropertyDefs', { definitions });
    graph.updateComponent(node.id, 'componentProperties', { values: Object.fromEntries(values) });
  };

  /**
   * Check one carried value through the SDK's OWN verifier before it can reach
   * the document, and say which element it was if it does not pass.
   *
   * The values that arrive here have been through `parsePropertyBag`, which
   * bounds the NAMES against a closed vocabulary and the shape and size of what
   * carries them, and deliberately never looks inside a value — a carried
   * record's keys are a designer's words rather than the protocol's. Crystal's
   * scene schema is lenient about both of these too, so `{horizontal: 'banana'}`
   * used to commit verbatim into a COLLABORATIVE document and be read back for
   * ever, on every client that opens it.
   *
   * `validateOps` rather than a check written here, and that is the whole point
   * of doing it this way: the words in these two values are the KEYS of per-host
   * translation tables on the far side, and the SDK is where the neutral
   * vocabulary is defined. A second opinion about what a constraint is would be
   * free to drift from the one the far side actually reads. It is asked with a
   * one-operation stream because that is its unit — a `ref` nothing in the
   * stream produces is simply a node that already exists, which is exactly what
   * this is.
   *
   * The rethrow is the never-silent half. `InvalidOpError` names the reason
   * precisely and the ELEMENT not at all, and a designer reading "value must be
   * a {horizontal,vertical} object" about a document holding four hundred of
   * them has been told nothing they can act on.
   */
  const assertCarriedValue = (node: BaseNode, property: string, operation: Operation): void => {
    try {
      validateOps([operation]);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`canvas sync will not write ${property} onto "${node.name || node.id}": ${reason}`);
    }
  };

  /** Write one carried property onto a node, in the document's own terms. */
  const writeProperty = (
    page: NonNullable<ReturnType<WorkspaceDoc['getPage']>>,
    node: BaseNode,
    property: string,
    value: SyncPropertyValue,
    intents: EditIntent[],
  ): void => {
    const graph = page.sceneGraph;
    switch (property) {
      case 'x':
      case 'y':
      case 'width':
      case 'height':
      case 'rotation': {
        const projected = componentPatchEditIntents({ kind: 'node', nodeId: node.id }, 'transform', {
          [property]: value as number,
        });
        // A transform patch always projects; a refusal would mean the property
        // model moved underneath us, and guessing past that is worse than stopping.
        if (!projected.ok) throw new Error(`canvas sync cannot set ${projected.path.join('.')}`);
        intents.push(...projected.intents);
        return;
      }
      case 'name':
        graph.updateNode(node.id, { name: String(value) });
        return;
      case 'opacity':
      case 'visible':
      case 'locked':
      case 'blendMode':
        graph.updateComponent(node.id, 'appearance', { [property]: value } as never);
        return;
      case 'cornerRadius':
        graph.updateComponent(node.id, 'cornerRadius', { cornerRadius: neutralCorner(value) });
        return;
      case 'clipContent':
        graph.updateComponent(node.id, 'children', { clipContent: Boolean(value) });
        return;
      case 'constraints':
        // VALIDATED first, for the same reason `flexLayout` below is and by the
        // same route. Both of these used to be cast raw while their sibling
        // asserted, and both words are read as the key of a per-host table on
        // the far side — so an unknown one is not a value that renders oddly, it
        // is a lookup that answers `undefined` and a write nobody notices.
        assertCarriedValue(node, 'constraints', {
          kind: 'set-constraints',
          ref: neutralNodeId(node.id),
          value: value as unknown as Constraints,
        });
        graph.updateComponent(node.id, 'constraints', value as unknown as ConstraintsComponent);
        return;
      case 'layoutGrids':
        assertCarriedValue(node, 'layoutGrids', {
          kind: 'set-layout-grids',
          ref: neutralNodeId(node.id),
          value: value as unknown as LayoutGrid[],
        });
        // The whole overlay, replaced. `updateComponent` merges at the COMPONENT
        // level and replaces the array it is handed, which is what a carried
        // `layoutGrids` value means: the set of grids, entire.
        graph.updateComponent(node.id, 'layoutGrids', { grids: engineGrids(value) });
        return;
      case 'flexLayout': {
        // `null` is the value "this container has no auto layout", and Crystal's
        // own `ChildrenComponent.layout` is `LayoutConfig | null` — so taking a
        // layout away is a write rather than a component that has to be removed.
        //
        // VALIDATED first, through the SDK's own assertion rather than a check
        // written here. The wire's parser bounds the envelope, not a property's
        // value, and Crystal's scene schema is lenient about a layout — so a
        // malformed one would land in the document and be read back for ever.
        // The assertion is the same one the SDK's own write path runs.
        if (value !== null) assertValidFlexLayout(value);
        graph.updateComponent(node.id, 'children', {
          layout: value === null ? null : (value as unknown as NonNullable<ChildrenComponent['layout']>),
        });
        return;
      }
      case 'flexChild':
        assertValidFlexChildLayout(value);
        // REPLACED, not merged. `updateComponent` writes a partial patch, and
        // the neutral child config OMITS an absent clamp — so a merge could
        // never carry a clamp being REMOVED: the old value would survive, be
        // read back, and be re-sent for ever. Clearing the component first makes
        // the write mean what the value says. Both land in the one action this
        // frame already runs inside, so it is still one undo entry.
        //
        // It also means an `alignSelf` CAN be cleared by an incoming config,
        // where a merge would have kept it for ever. That does not happen
        // through a live pairing today, and the reason is worth stating rather
        // than being mistaken for a promise: a node carrying an `alignSelf`
        // reports `flexChild` as unreadable, the reconciler leaves a property
        // only one side reports alone, and an unreadable value is REPORTED
        // rather than used to force a write. So the loss is named and stays
        // named until a person changes it in Crystal.
        graph.removeComponent(node.id, 'layoutChild');
        graph.updateComponent(node.id, 'layoutChild', value as unknown as LayoutChildConfig);
        return;
      // A paint set is a COLLECTION, and `updateComponent` is a documented
      // no-op on one. Replacing the whole ordered set in a single CRDT
      // transaction is the operation the scene graph offers for exactly this,
      // and it is what a carried `fills` value means: the set, entire.
      case 'fills':
        // The fills this node ALREADY has travel in, because one thing about
        // them does not cross: the neutral `Paint` has no visibility flag, so a
        // hidden fill reads as a visible one. A writer that re-stated `visible:
        // true` would un-hide a fill a designer deliberately hid, on a sync pass
        // that had nothing to say about visibility at all. The registry names
        // the loss (`node.paintVisible`); this makes sure it is only a loss and
        // never a change.
        graph.replaceCollectionItems(node.id, 'fills', neutralFills(value, node.components.fills?.fills));
        return;
      case 'strokes':
        graph.replaceCollectionItems(node.id, 'strokes', neutralStrokes(value));
        return;
      case 'effects':
        graph.replaceCollectionItems(node.id, 'effects', neutralEffects(value));
        return;
      case 'characters': {
        const text = node.components.text;
        // The boundary above only sends `characters` to a node that reported it,
        // so a node without a text component here is a disagreement between this
        // adapter and the registry, not a value to drop.
        if (text === undefined) throw new Error('canvas sync cannot set text on a node with no text content');
        setPlainTextOnYFragment(text.doc, String(value));
        return;
      }
      case 'variantProperties':
      case 'componentProperties': {
        const set = componentSetOf(graph, node);
        // The boundary only sends these to a node that REPORTED them, and only
        // a node inside a set can report one. Reaching here without a set is a
        // disagreement between this adapter and the read above, not a value to
        // drop quietly.
        if (set === undefined) {
          throw new Error(`canvas sync cannot set ${property} on a node that is not in a component set`);
        }
        if (property === 'variantProperties') {
          writeVariantProperties(graph, set, node, value as Record<string, string>);
        } else {
          writeComponentProperties(
            graph,
            set,
            node,
            value as Record<string, { type: ComponentPropertyType; value: string | boolean }>,
          );
        }
        return;
      }
      default:
        throw new Error(`canvas sync has no way to write "${property}"`);
    }
  };

  return {
    file(): SyncDocumentFile | null {
      return workspaceIdentity(doc);
    },

    /**
     * Every page, everything on every page, and everything this reader could not
     * describe.
     *
     * Every page, because a pairing binds a FILE. A read scoped to one page
     * would report every other page as empty, and the reconciler reads an empty
     * page as one somebody emptied.
     *
     * The neutral read is allowed to REFUSE a value — an angular or diamond
     * gradient has no neutral paint, and `convertPaintToNeutral` says so with a
     * typed `Unavailable` rather than inventing one. That refusal must not
     * escape this function: a read runs on every pass in both directions, so one
     * such fill anywhere in the paired file would stop sync entirely, and the
     * throw is swallowed two frames up where nobody would ever see it.
     *
     * Nor may the node simply be left out. A node missing from a read is
     * indistinguishable from a node somebody deleted, and the reconciler would
     * remove the client's copy of it — destroying content because a gradient
     * could not be read. So it is NAMED, with the reader's own words, and the
     * session cuts it. The client's half of this has worked this way since it
     * was written; this is the same channel on this side.
     */
    read(): SyncDocumentRead {
      const pages: SyncDocumentPage[] = [];
      const nodes: SyncDocumentNode[] = [];
      const dropped: SyncDocumentDrop[] = [];
      // ONE capture for the whole pass. A gesture moves between two reads of the
      // same page as readily as between two frames, and a page reported half
      // from one moment of a drag and half from the next would describe a
      // document that never existed.
      const project = options.liveGesture?.capture() ?? null;

      doc.getPages().forEach((page, pageIndex) => {
        pages.push({ id: page.id, name: page.name, index: pageIndex });
        const graph = page.sceneGraph;

        /** A cut container takes its subtree with it — named, not forgotten. */
        const dropSubtree = (containerId: string, detail: string): void => {
          for (const id of graph.getChildIds(containerId)) {
            const node = graph.getNode(id);
            if (node === undefined) continue;
            dropped.push({
              nodeId: id,
              kind: neutralKind(node),
              name: node.name,
              reason: 'UnsupportedAncestor',
              detail,
            });
            dropSubtree(id, detail);
          }
        };

        // Parents before children, and each node's position among ALL its
        // siblings — the two facts a page read is for.
        const walk = (parentId: string | null): void => {
          const parent = parentId === null ? null : (graph.getNode(parentId) ?? null);
          graph.getChildIds(parentId).forEach((id, index) => {
            const held = graph.getNode(id);
            if (held === undefined) return;
            // A node this port is PREVIEWING on the far side's behalf is
            // reported as it was before the preview, and that is the rule the
            // whole two-phase design rests on: a preview is a picture of the
            // CLIENT's state, drawn here so a person can see it, and reporting
            // it back as this document's own would tell the reconciler that
            // Crystal had made the very change it is being shown. It would then
            // find the two sides in agreement, have nothing to apply, and leave
            // the settle with nothing to write — so putting the preview back
            // would put the element back where the gesture started.
            const previewOf = previewed.get(id);
            const committed =
              previewOf === undefined
                ? held
                : { ...held, components: { ...held.components, transform: previewOf.transform } };
            // Where this element is BEING DRAWN, which during a gesture is not
            // where the document holds it: a drag in Crystal previews outside
            // the document entirely and writes once on release. Identical to
            // the committed node whenever no gesture is in flight, and the same
            // object, so nothing downstream pays for the projection.
            //
            // Applied AFTER the rollback above, and the order matters in the one
            // case where both apply: this user has grabbed an element the far
            // side is also dragging. The hand on THIS machine is the one whose
            // owner is looking at the screen.
            const node = project === null ? committed : project(graph, committed);
            const set = componentSetOf(graph, node);
            const instance = node.components.instance;
            let properties: SyncPropertyBag;
            // Values this node has that the neutral model cannot express. A
            // typed capability refusal costs the VALUE and is named here;
            // anything else still drops the node, below.
            const unreadable: SyncDocumentUnreadableValue[] = [];
            try {
              properties = propertiesOf(node, set, parent, (property, cause) => {
                unreadable.push({ property, detail: cause instanceof Error ? cause.message : String(cause) });
              });
            } catch (cause) {
              const kind = neutralKind(node);
              dropped.push({
                nodeId: id,
                kind,
                name: node.name,
                reason: 'UnreadableProperty',
                detail: cause instanceof Error ? cause.message : String(cause),
              });
              if (instance === undefined) {
                dropSubtree(id, `its container "${node.name}" (${kind}) could not be read`);
              }
              return;
            }
            nodes.push({
              id,
              pageId: page.id,
              kind: neutralKind(node),
              parentId,
              index,
              properties,
              // Absent when nothing was refused, so the ordinary node carries no
              // extra shape — and present, always, the moment one was.
              ...(unreadable.length === 0 ? {} : { unreadable }),
              // Which component this is an instance OF: the specific variant,
              // not the set, because that is what "an instance of THIS" means on
              // both sides — and it is what the far side has to be handed to
              // make one.
              ...(instance === undefined ? {} : { componentId: instance.variantId }),
            });
            // An instance's sublayers are its component's content resolved here,
            // and Crystal does not even materialize them as nodes —
            // `getChildIds` on an instance is empty. The recursion is skipped
            // anyway, so the rule is STATED rather than left to depend on that.
            if (instance === undefined) walk(id);
          });
        };
        walk(null);
      });

      return { pages, nodes, dropped };
    },

    async applyOperations(
      label,
      pageOperations,
      operations,
      phase,
    ): Promise<{ readonly nodes: readonly SyncDocumentCreated[]; readonly pages: readonly SyncDocumentCreatedPage[] }> {
      // A tick inside a gesture the far side is still making. Applied so the
      // element MOVES here, through the untracked channel so it costs no undo
      // entry, and remembered so it can be put back when the gesture settles.
      // Nothing is created, removed or reparented on a tick — see
      // `LIVE_PROPERTIES` — and nothing needs to be: the reconciler derives
      // whatever is still outstanding on every pass, so the settle applies the
      // rest in full.
      if (phase === 'live') {
        applyLive(operations);
        return { nodes: [], pages: [] };
      }

      // The hand has stopped. Everything the ticks previewed goes back FIRST,
      // untracked, so the tracked action below starts from the document as it
      // was before the gesture — which is what makes its single undo entry span
      // the whole movement instead of its last half-second.
      revertPreviews();

      const created: SyncDocumentCreated[] = [];
      const createdPages: SyncDocumentCreatedPage[] = [];
      const pageIdsBefore = doc.getPages().map((page) => page.id);
      const deletedPageIds = pageOperations
        .filter((operation) => operation.kind === 'delete-page')
        .map((operation) => operation.pageId);
      const pageHistoryBefore = doc.capturePageHistory(
        [...pageIdsBefore, ...deletedPageIds],
        deletedPageIds,
      );

      // ONE labeled action for the whole frame — pages included. The other side
      // made one edit, so this side grows one undo entry.
      //
      // Page registry changes travel as a sidecar on this exact action. `yPages`
      // stays out of UndoManager scope because observing that ancestor changes
      // SceneGraph event paths.
      const result = await runner.run(label, (mutation, action) => {
        if (pageOperations.length > 0) {
          action.onRollback(() => {
            const currentIds = doc.getPages().map((page) => page.id);
            const current = doc.capturePageHistory([
              ...currentIds,
              ...pageIdsBefore,
              ...createdPages.map((page) => page.pageId),
            ]);
            doc.ephemeralLive(() => doc.restorePageHistory(current, pageHistoryBefore));
          });
        }
        // Edit intents are planned against ONE page, so they are collected per
        // page rather than in one list that would then have to be told apart.
        const intentsByPage = new Map<string, EditIntent[]>();
        const intentsFor = (pageId: string): EditIntent[] => {
          const held = intentsByPage.get(pageId);
          if (held !== undefined) return held;
          const fresh: EditIntent[] = [];
          intentsByPage.set(pageId, fresh);
          return fresh;
        };
        // A `ref` may name a node or a page created earlier in this same batch,
        // which is how a whole subtree — or a whole page of one — arrives as one
        // action.
        const realOf = new Map<string, string>();
        const realPageOf = new Map<string, string>();
        const resolve = (key: string | null): string | null => (key === null ? null : (realOf.get(key) ?? key));
        const resolvePage = (key: string): string => realPageOf.get(key) ?? key;

        /**
         * Apply page operations, in the phase the caller asked for.
         *
         * The three phases are the port's obligation: a page must exist before a
         * node is created on it, and must not be removed until a node leaving it
         * has been moved off. `splitPageOperations` is `@repo/canvas-sync`'s so
         * that no applier writes the ordering rule out a second time.
         */
        const applyPages = (phase: readonly SyncDocumentPageOperation[]): void => {
          for (const operation of phase) {
            const order = doc.getPages().map((page) => page.id);
            switch (operation.kind) {
              case 'create-page': {
                const id = doc.addPage(operation.name);
                realPageOf.set(operation.ref, id);
                createdPages.push({ ref: operation.ref, pageId: id });
                // `addPage` appends. Putting it where the anchor says needs the
                // order AFTER the append, which is why it is re-read here — and
                // the seat is computed with the new page excluded, exactly as a
                // move's is.
                const next = doc.getPages().map((page) => page.id);
                const anchor = operation.after === null ? null : resolvePage(operation.after);
                const seat = seatAfter(next, id, anchor);
                const rest = next.filter((candidate) => candidate !== id);
                rest.splice(seat, 0, id);
                doc.reorderPages(rest);
                break;
              }
              case 'delete-page':
                // Crystal has no floor of one page, and neither has this: a
                // deletion the other side already made crosses whole. A page
                // that has gone between the decision and the write is not an
                // error — it is what we were asked to do.
                if (doc.getPage(operation.pageId) !== undefined) doc.removePage(operation.pageId);
                break;
              case 'rename-page':
                if (doc.getPage(operation.pageId) !== undefined) doc.renamePage(operation.pageId, operation.name);
                break;
              case 'move-page': {
                if (doc.getPage(operation.pageId) === undefined) break;
                const anchor = operation.after === null ? null : resolvePage(operation.after);
                const seat = seatAfter(order, operation.pageId, anchor);
                const rest = order.filter((candidate) => candidate !== operation.pageId);
                rest.splice(seat, 0, operation.pageId);
                doc.reorderPages(rest);
                break;
              }
            }
          }
        };

        const phased = splitPageOperations(pageOperations);
        applyPages(phased.before);

        for (const operation of operations) {
          switch (operation.kind) {
            case 'create': {
              const page = doc.getPage(resolvePage(operation.pageId));
              // A page that is not there is a page this frame could not make —
              // the content on it is already cut and named upstream, so there is
              // nothing here to do and nothing to say twice.
              if (page === undefined) break;
              const graph = page.sceneGraph;
              // Born with its geometry rather than nudged into place afterwards.
              // An edit intent is planned against the document as this action
              // FOUND it, so one aimed at a node this same action just created
              // has nothing to plan against — and a create whose geometry
              // quietly did not land is re-sent on every pass, for ever.
              const transform = transformFrom(operation.properties);
              const parent = resolve(operation.parentId);
              const node = bornAs(operation, transform, resolve(operation.componentId), graph);
              requireAcceptingParent(
                graph,
                parent,
                node,
                'create',
                typeof operation.properties.name === 'string' ? operation.properties.name : undefined,
              );
              graph.addNode(node, parent, indexAfter(graph, parent, resolve(operation.after)));
              realOf.set(operation.ref, node.id);
              created.push({ ref: operation.ref, nodeId: node.id });
              const fresh = graph.getNode(node.id);
              if (fresh === undefined) throw new Error('canvas sync could not read back the node it created');
              for (const [property, value] of Object.entries(operation.properties)) {
                if (value !== undefined && !GEOMETRY.has(property)) {
                  writeProperty(page, fresh, property, value, intentsFor(page.id));
                }
              }
              break;
            }
            case 'delete': {
              const located = pageHolding(operation.nodeId);
              if (located === null) break;
              // NOT `graph.removeNode`. Deleting a component with a plain remove
              // leaves every instance of it pointing at nothing — the exact
              // orphan this has to avoid — so the deletion goes through the
              // operation that detaches dependent instances first. On a node
              // nothing depends on it is the same deletion.
              removeNodesPreservingComponentInstances(doc, mutation, {
                pageId: located.id,
                nodeIds: [operation.nodeId],
              });
              break;
            }
            case 'place': {
              const page = doc.getPage(resolvePage(operation.pageId));
              if (page === undefined) break;
              const from = pageHolding(operation.nodeId);
              if (from === null) break;
              // A move BETWEEN pages cannot reach here: the boundary declares
              // `relocate` uncarried for every pairing, so the reconciler cuts
              // such an element and names it rather than emitting a placement.
              // If it ever does reach here, this is a disagreement between the
              // boundary and this port, and the port's rule is that such a thing
              // THROWS — a sync that looked correct while dropping it would hide
              // the disagreement.
              if (from.id !== page.id) {
                throw new Error(
                  `canvas sync cannot move "${operation.nodeId}" from page "${from.id}" to page "${page.id}": ` +
                    'Crystal has no cross-page move, and the boundary should have cut this element',
                );
              }
              const parent = resolve(operation.parentId);
              const node = page.sceneGraph.getNode(operation.nodeId);
              if (node === undefined) break;
              requireAcceptingParent(page.sceneGraph, parent, node, 'place');
              page.sceneGraph.moveNode(
                operation.nodeId,
                parent,
                indexAfter(page.sceneGraph, parent, resolve(operation.after)),
              );
              break;
            }
            case 'update': {
              const located = pageHolding(operation.nodeId);
              // A node that has gone between the decision and the write is not
              // an error: the deletion is on its way through the same channel.
              if (located === null) break;
              const node = located.sceneGraph.getNode(operation.nodeId);
              if (node === undefined) break;
              for (const [property, value] of Object.entries(operation.properties)) {
                if (value !== undefined) writeProperty(located, node, property, value, intentsFor(located.id));
              }
              break;
            }
          }
        }

        // Deletions last, so a node moved OFF a page that is going has already
        // gone somewhere else.
        applyPages(phased.after);

        for (const [pageId, forPage] of intentsByPage) {
          if (forPage.length > 0) applyEditIntents(doc, mutation, { pageId, intents: forPage });
        }

        if (pageOperations.length > 0) {
          doc.anchorPageHistoryAction();
        }
      });
      if (!result.ok) throw new Error(`canvas sync could not apply a change: ${result.error.message}`);
      if (pageOperations.length > 0) {
        const pageIdsAfter = doc.getPages().map((page) => page.id);
        const pageHistoryAfter = doc.capturePageHistory(
          [...pageIdsBefore, ...pageIdsAfter],
          createdPages.map((page) => page.pageId),
        );
        doc.createHistoryReceipt(result.origin).recordApplied({
          apply: () => doc.restorePageHistory(pageHistoryBefore, pageHistoryAfter),
          revert: () => doc.restorePageHistory(pageHistoryAfter, pageHistoryBefore),
        });
      }
      return { nodes: created, pages: createdPages };
    },

    abandonLive(): void {
      revertPreviews();
    },

    observe(onChanged): () => void {
      // Every batch on every page, plus the page LIST — including the ones
      // `applyOperations` above just produced. The session needs to hear its own
      // writes: they are what moves the baseline it decides everything else
      // against, and it recognises them by value rather than by being told who
      // made them.
      //
      // Subscriptions are re-established whenever the page list moves, because a
      // page made after pairing has to be watched too — a port that subscribed
      // once per page at pairing time would go deaf to every page created
      // afterwards, which is exactly what this ticket exists to carry.
      //
      // `subscribeAll` fans out INSIDE the observer batch, and a scene mutation
      // from there is refused by design. The session only schedules work here,
      // so the read and the write both land after the batch has closed.
      //
      // A document change is always reported as `'settle'`, and that is exact
      // rather than approximate: this document only changes when something has
      // been committed to it, because a gesture in Crystal previews outside it.
      // The untracked writes this port makes ITSELF while previewing somebody
      // else's gesture come back through here too, and reporting them as
      // settled is right for the same reason — what the session does with the
      // notification is read the document and compare, and by then the phase in
      // force is the one the far side declared.
      let perPage: (() => void)[] = [];
      const resubscribe = (): void => {
        for (const stop of perPage) stop();
        perPage = doc.getPages().map((page) => page.sceneGraph.subscribeAll(() => onChanged('settle')));
      };
      resubscribe();
      const stopPages = doc.subscribePages(() => {
        resubscribe();
        onChanged('settle');
      });
      // The gesture this machine's own user is making — the only channel that
      // says anything at all while a drag is in progress, because the drag does
      // not touch the document. Its END is reported as a settle whether it was
      // committed or abandoned: a cancelled drag leaves the document exactly as
      // it was and still has to be told, or the far side keeps the last preview
      // for ever.
      const stopGesture =
        options.liveGesture?.subscribe(() => {
          onChanged(options.liveGesture?.capture() === null ? 'settle' : 'live');
        }) ?? (() => undefined);
      return () => {
        stopGesture();
        stopPages();
        for (const stop of perPage) stop();
        perPage = [];
      };
    },
  };

}


/**
 * Neutral values back in the document's own shapes.
 *
 * Each is the SDK converter followed by the plugin host's binding — the exact
 * inverse of the read above, in the same two steps and the same order, so a
 * value that crosses and comes home is the value that left.
 */
function neutralCorner(value: SyncPropertyValue): CornerRadius {
  return fromCrystalCorner(
    typeof value === 'number'
      ? { radius: value }
      : {
          topLeft: (value as readonly number[])[0] ?? 0,
          topRight: (value as readonly number[])[1] ?? 0,
          bottomRight: (value as readonly number[])[2] ?? 0,
          bottomLeft: (value as readonly number[])[3] ?? 0,
        },
  );
}

/**
 * Which held fill each arriving one is, so its visibility can be kept.
 *
 * The neutral paint carries no visibility and no identity, so the
 * correspondence has to be reconstructed — and getting it wrong turns a stated
 * LOSS into a silent CHANGE, which is the thing this exists to prevent. Two
 * passes, in this order, because each is exact where the other is not:
 *
 * 1. **By VALUE.** A held fill whose paint is equal to the arriving one is that
 *    fill. Exact when the far side reordered the set or inserted into it, which
 *    is where matching on position lands a hidden fill's flag on its neighbour.
 *    Matched greedily and consumed, so two identical paints take two held fills
 *    rather than the same one twice.
 * 2. **By POSITION**, over what neither pass has claimed. This is the restyle
 *    case: the fill at slot 1 changed colour, so nothing matches it by value,
 *    and slot 1 is still the fill it is.
 *
 * Anything still unmatched is a fill this node did not have, and a new fill is
 * visible. The residual is a set that was BOTH reordered and restyled in one
 * pass, which no reconstruction can tell from a replacement.
 */
function heldVisibility(arriving: readonly Paint[], held: readonly Fill[]): (boolean | undefined)[] {
  // Slots of the HELD list that some arriving paint has already claimed. Both
  // passes index that same list — the second one happens to use the arriving
  // position as a held slot, which is exactly what "by position" means.
  const claimedHeld = new Set<number>();
  const matched: (boolean | undefined)[] = arriving.map(() => undefined);

  arriving.forEach((paint, index) => {
    const slot = held.findIndex((candidate, at) => !claimedHeld.has(at) && equalPaint(candidate.paint, paint));
    if (slot === -1) return;
    claimedHeld.add(slot);
    matched[index] = held[slot]!.visible;
  });

  arriving.forEach((_, index) => {
    if (matched[index] !== undefined || claimedHeld.has(index)) return;
    const candidate = held[index];
    if (candidate === undefined) return;
    claimedHeld.add(index);
    matched[index] = candidate.visible;
  });

  return matched;
}

/**
 * @param held The fills this node already has. Their visibility is kept, because
 * the neutral paint that arrived carries none — see the call site and
 * {@link heldVisibility}.
 */
function neutralFills(value: SyncPropertyValue, held: readonly Fill[] | undefined): Fill[] {
  const paints = (value as readonly unknown[]).map((paint) => ({
    // The neutral model folds a fill's opacity onto the paint, which is what
    // the read direction unfolded; putting it back is the exact inverse.
    opacity: (paint as { opacity?: number }).opacity ?? 1,
    paint: crystalConverter.paintToHost(paint as never).value,
  }));
  const hostPaints = paints.map((entry) => fromCrystalPaint(entry.paint));
  const visibility = heldVisibility(hostPaints, held ?? []);

  return paints.map((entry, index) =>
    fromCrystalFill({ paint: entry.paint, opacity: entry.opacity, visible: visibility[index] ?? true }),
  );
}

function neutralStrokes(value: SyncPropertyValue): Stroke[] {
  return (value as readonly unknown[]).map((stroke) =>
    fromCrystalStroke(crystalConverter.strokeToHost(stroke as never).value),
  );
}

function neutralEffects(value: SyncPropertyValue): Effect[] {
  return (value as readonly unknown[]).map((effect) => crystalConverter.effectToHost(effect as never).value as Effect);
}
