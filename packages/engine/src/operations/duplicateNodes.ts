import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { OwnedLocalScene } from '../scene/LocalSceneView';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  cloneSubtreeWithIdentity,
  isComponentSetVariant,
} from '../scene/componentHelpers';
import {
  createCloneIdentityContext,
  type CloneIdentityContext,
} from '../nodes/cloneMode';
import {
  collectDuplicateIdentityMaps,
  rewriteDuplicateNodeReferences,
  type ClonedNode,
} from '../nodes/duplicateNodeReferences';
import { indexAfter } from '../crdt/FractionalIndex';
import {
  concatAffine,
  IDENTITY_AFFINE,
  invertAffine,
  nodeWorldAffine,
  transformComponentFromAffine,
  type Affine2D,
} from '../geometry';

/**
 * Why a duplicate could not be prepared, projected or materialized.
 *
 * Every one of these is terminal for the WHOLE request: a duplicate forest is
 * all-or-nothing, so nothing is prepared, nothing is projected and nothing is
 * written when any single root fails.
 *
 *  - `missing-source`   — a requested id is not in the graph.
 *  - `invalid-root-set` — the request itself cannot describe a forest (it is
 *                         empty), or a placement names something that is not
 *                         one of this forest's result roots.
 *  - `singular-placement` — a direct variant's instance has no finite placement
 *                         in the space it would be created in.
 *  - `stale-source`     — the document moved under a forest prepared earlier:
 *                         a source disappeared or was reparented, or a
 *                         placement's destination no longer resolves.
 */
export type DuplicateForestFailure =
  | { readonly kind: 'missing-source'; readonly sourceId: string }
  | { readonly kind: 'invalid-root-set'; readonly sourceIds: readonly string[] }
  | { readonly kind: 'singular-placement'; readonly sourceId: string }
  | { readonly kind: 'stale-source'; readonly sourceId: string };

/** One source root and the root the duplicate of it will have. */
export interface DuplicateForestRoot {
  readonly sourceId: string;
  readonly resultId: string;
}

/**
 * Where one result root goes, overriding what the preparation measured.
 *
 * `transform` overrides the root's `x`/`y` ONLY, in the placement parent's local
 * space — a drag carries a copy to a new position, it does not resize or turn
 * it. `index` is a numeric sibling position for {@link
 * PreparedDuplicateForest.materialize}; {@link PreparedDuplicateForest.project}
 * ignores it, because an overlay orders its ghosts by fractional key and the
 * base for that key belongs to the caller (see
 * {@link DuplicateForestProjectionOptions.lastSiblingIndex}).
 */
export interface DuplicateRootPlacement {
  /**
   * PRECONDITION THE CALLER OWES: this parent must already have been accepted
   * for this root by `canAcceptChildInGraph(graph, parent, child)` (from
   * `@repo/engine/nodes`). The forest WRITES this parent link and checks only
   * that the parent still resolves — the scene graph does not enforce placement
   * rules either, so a destination nobody checked produces an illegal document
   * silently: a child inside a read-only `instance`, or a `section` under a
   * plain frame, both of which `canAcceptChild` refuses.
   *
   * The forest cannot run the check itself, for two reasons. It EXECUTES a
   * placement rather than choosing one — the code that resolved this
   * destination (`findDropTargetContainer`, the paste target, the layer-drag
   * controller) is the code that knows what the user aimed at and can offer an
   * alternative when the answer is no. And its child is a DETACHED node that is
   * not in any graph, so `getDescendants(child.id)` comes back empty and the
   * relational validators — instance-cycle prevention above all — would return
   * a pass they have not actually established. A check that silently
   * under-checks is worse than an absent one.
   *
   * Omitting a placement for a root is always safe: the copy then lands under
   * the source's own parent, which already accepts the source.
   */
  readonly parentId: string | null;
  readonly index?: number;
  readonly transform?: Readonly<{ x: number; y: number }>;
}

/**
 * Per-root placement, keyed by RESULT id — the id of the copy, not of the
 * source. A gesture decides where the thing it is dragging lands, and the thing
 * it is dragging is the copy.
 */
export type DuplicateForestPlacement = ReadonlyMap<
  string,
  DuplicateRootPlacement
>;

export type PrepareDuplicateForestResult =
  | { readonly ok: true; readonly prepared: PreparedDuplicateForest }
  | { readonly ok: false; readonly error: DuplicateForestFailure };

/** The outcome of one terminal act — projection or materialization. */
export type DuplicateForestApplyResult =
  | { readonly ok: true; readonly rootIds: readonly string[] }
  | { readonly ok: false; readonly error: DuplicateForestFailure };

/** The brief-named alias for {@link PreparedDuplicateForest.materialize}'s result. */
export type DuplicateForestMaterializeResult = DuplicateForestApplyResult;

export interface DuplicateForestProjectionOptions {
  /**
   * The fractional index of the LAST existing sibling under `parentId`, or
   * `null` when there is none. Every ghost the forest places under that parent
   * chains `indexAfter` from it, so the copies stack above what is already
   * there in the order the forest holds them.
   *
   * Ownership of "what is already there" stays with the caller on purpose: the
   * forest holds an `OwnedLocalScene`, which is a WRITE capability over one
   * owner's projection and cannot read the merged child order — only the
   * LocalScene root can, and only the renderer holds that. Omit it and ghosts
   * are added with no index, which is what a preview that does not care about
   * sibling order wants.
   */
  readonly lastSiblingIndex?: (parentId: string | null) => string | null;
  /**
   * Last chance to shape each node before it becomes a ghost — the workspace
   * preview's `opacity: 0.5` is the reason this exists. It runs on EVERY node
   * of the forest, roots and descendants alike, and must preserve each node's
   * `id`; the parent link is supplied to `addGhost` separately, so changing it
   * here has no effect.
   */
  readonly mapNode?: (node: BaseNode) => BaseNode;
}

/**
 * Reads a node's parent link — `undefined` when the node is not there at all,
 * `null` when it is at the root.
 *
 * Used ONLY to resolve a placement DESTINATION, in whichever world the terminal
 * act is about to write into: the graph for `materialize`, the merged effective
 * scene for `project`, where a ghost parent is a legal destination. The
 * staleness half of the preflight never goes through this — see
 * {@link RootFingerprint}.
 */
type ParentLookup = (id: string) => string | null | undefined;

/**
 * Why a root recorded one parent link — which decides whether a placement can
 * make it irrelevant.
 *
 *  - `destination` — the link is ONLY where this copy lands when the caller
 *    supplies no placement of its own. A generic clone's source parent, and a
 *    variant instance's ComponentSet parent (the instance is created as a
 *    SIBLING of the set), are both this. An explicit placement replaces the
 *    fact outright, so it stops being checked for that root.
 *  - `identity` — the link is part of what the prepared node MEANS, and no
 *    placement can replace it. A direct variant's own parent is this: it is
 *    whether the variant is still a child of the very ComponentSet whose id is
 *    already baked into the prepared instance's `componentSetId`. Move the
 *    variant into a different set and the copy would point at a component its
 *    source no longer belongs to — so this is checked however the copy is
 *    placed.
 */
type FingerprintRole = 'destination' | 'identity';

/** One parent link the preparation measured, and why. */
interface FingerprintRead {
  readonly nodeId: string;
  readonly parentId: string | null;
  readonly role: FingerprintRole;
}

/**
 * What the preparation READ for one root, so a terminal act can prove it is
 * still true.
 *
 * `reads` holds existence plus the parent link of every node whose derivation
 * depended on it: the source root and, for a direct variant, its ComponentSet
 * as well. Nothing else is fingerprinted — the prepared nodes are snapshots, so
 * a source EDITED afterwards yields an out-of-date copy, not an invalid one,
 * and re-fingerprinting content would make a forest go stale on every
 * keystroke.
 *
 * These are always checked against the CANONICAL graph the forest was prepared
 * from, never against a merged overlay. An overlay's effective parent folds in
 * every owner's reparent claims, and a claim is a PREVIEW of a move nobody has
 * made — a Move drag dwelling over a frame holds one on the very node the user
 * then Option-drags. Reading it as if the document had moved would refuse the
 * whole projection with no visible cause.
 *
 * EXISTENCE is required for every entry, always: a copy of a deleted node is
 * meaningless, and a variant's instance names its source by id. The PARENT LINK
 * is required per entry according to its {@link FingerprintRole} — a placement
 * excuses this root's `destination` link and nothing else.
 */
interface RootFingerprint {
  readonly sourceId: string;
  readonly resultId: string;
  /** Where the copy lands when the caller supplies no placement for it. */
  readonly defaultParentId: string | null;
  /** The parent links this root's preparation measured. */
  readonly reads: readonly FingerprintRead[];
}

interface PreparedRootNodes {
  /** The root followed by its descendants, parents before children. */
  readonly nodes: readonly BaseNode[];
  /**
   * The nodes this root STRUCTURALLY cloned, paired with their sources.
   *
   * Empty for a direct variant: its result is an INSTANCE of the component, a
   * different kind of thing from the variant it came from, so no reference to
   * that variant may be re-pointed at it. Keeping the semantic result out of
   * this list is what rules that out by construction.
   */
  readonly cloned: readonly ClonedNode[];
  /** The parent links this preparation measured, each with its role. */
  readonly reads: readonly FingerprintRead[];
}

type PrepareRootResult =
  | { readonly ok: true; readonly prepared: PreparedRootNodes }
  | { readonly ok: false; readonly error: DuplicateForestFailure };

/**
 * A complete, immutable set of copies waiting for one terminal act.
 *
 * Preparation happens once and touches nothing; the forest is then either
 * PROJECTED as a preview or MATERIALIZED into the document, as many times and
 * as late as the caller likes. Both terminals preflight the whole request —
 * every source fingerprint and every placement — before writing their first
 * node, so a forest never lands half-applied.
 *
 * The detached nodes, their insertion order and the fingerprints stay private:
 * a caller that could reach them could place one copy without its siblings,
 * which is the exact partial state this class exists to rule out.
 */
export class PreparedDuplicateForest {
  /**
   * The graph the forest was prepared from — the one authority on whether its
   * sources are still what was measured. Held for the life of the forest, which
   * is one gesture or one command; a gesture that outlives its page cancels
   * rather than materializing, and a forest carried to another graph fails its
   * own staleness check because its sources do not resolve there.
   */
  private readonly sourceGraph: SceneGraphLike;
  private readonly forestRoots: readonly DuplicateForestRoot[];
  private readonly nodes: readonly BaseNode[];
  private readonly fingerprints: readonly RootFingerprint[];
  private readonly resultRootIds: ReadonlySet<string>;

  private constructor(
    sourceGraph: SceneGraphLike,
    fingerprints: readonly RootFingerprint[],
    nodes: readonly BaseNode[],
  ) {
    this.sourceGraph = sourceGraph;
    this.fingerprints = fingerprints;
    this.nodes = nodes;
    this.forestRoots = fingerprints.map(({ sourceId, resultId }) => ({
      sourceId,
      resultId,
    }));
    this.resultRootIds = new Set(fingerprints.map((root) => root.resultId));
  }

  /**
   * The one way to build a forest — see {@link prepareDuplicateForest}, which
   * is the exported spelling. The constructor is private so no caller can
   * assemble a forest whose fingerprints do not describe its nodes.
   */
  static prepare(
    graph: SceneGraphLike,
    sourceIds: readonly string[],
  ): PrepareDuplicateForestResult {
    const sources = normalizeDuplicateRoots(graph, sourceIds);
    if ('kind' in sources) return { ok: false, error: sources };

    // ONE identity context for the whole forest. Two roots cloned through two
    // contexts would each regenerate the logical layers of the family they
    // contain with no way to agree, so a reference from one copy into the other
    // could not be followed. The per-node family scope inside the context still
    // keeps two families' identical persisted ids apart.
    const identity = createCloneIdentityContext('independent');
    const fingerprints: RootFingerprint[] = [];
    const prepared: PreparedRootNodes[] = [];
    for (const source of sources) {
      const result = prepareRoot(graph, source, identity);
      if (!result.ok) return { ok: false, error: result.error };
      const root = result.prepared.nodes[0]!;
      fingerprints.push({
        sourceId: source.id,
        resultId: root.id,
        defaultParentId: root.parentId,
        reads: result.prepared.reads,
      });
      prepared.push(result.prepared);
    }
    return {
      ok: true,
      prepared: new PreparedDuplicateForest(
        graph,
        fingerprints,
        rewriteForestReferences(prepared, identity),
      ),
    };
  }

  /** The result roots, in normalized source order. */
  get roots(): readonly DuplicateForestRoot[] {
    return this.forestRoots;
  }

  /**
   * Add the whole forest to `overlay` as ghosts. The document graph is never
   * touched — this is what a live preview draws.
   *
   * A placement's `parentId` is a destination the CALLER has already accepted
   * with `canAcceptChildInGraph`; see {@link DuplicateRootPlacement.parentId}.
   * A ghost is not a document node, so a preview drawn into a destination the
   * document would refuse simply shows the user a move that the terminal
   * `materialize` will then reject — which is why the precondition is owed
   * here too, not only on the write.
   */
  project(
    overlay: OwnedLocalScene,
    placement: DuplicateForestPlacement,
    options: DuplicateForestProjectionOptions = {},
  ): DuplicateForestApplyResult {
    const error = this.preflight(placement, (id) =>
      overlay.getEffectiveParent(id),
    );
    if (error) return { ok: false, error };
    const { lastSiblingIndex, mapNode } = options;
    const placed = this.placedNodes(placement);
    overlay.batch(() => {
      const chained = new Map<string | null, string>();
      for (const node of placed) {
        const parentId = node.parentId;
        let index: string | undefined;
        if (lastSiblingIndex) {
          index = indexAfter(
            chained.get(parentId) ?? lastSiblingIndex(parentId),
          );
          chained.set(parentId, index);
        }
        overlay.addGhost(mapNode ? mapNode(node) : node, parentId, index);
      }
    });
    return { ok: true, rootIds: this.resultIds() };
  }

  /**
   * Write the whole forest into `graph` as one batch. A failed preflight writes
   * nothing at all.
   *
   * `graph` must be the graph the forest was prepared from; a foreign graph is
   * a caller bug rather than a supported mode, and only its coarsest form (the
   * roots' destination parents missing there) is detected.
   *
   * PRECONDITION THE CALLER OWES: every placement's `parentId` must already
   * have been accepted for its root by `canAcceptChildInGraph`. This method
   * writes the parent link it is given and validates only that the parent still
   * resolves — `SceneGraph.addNode` does not check placement rules either, so
   * nothing between here and the document will catch an illegal destination.
   * See {@link DuplicateRootPlacement.parentId} for why the check belongs to
   * whoever chose the destination.
   *
   * Does NOT open an atomic transaction — the caller groups this with whatever
   * else its action does into a single undo entry.
   */
  materialize(
    graph: SceneGraphLike,
    placement: DuplicateForestPlacement,
  ): DuplicateForestMaterializeResult {
    const error = this.preflight(
      placement,
      (id) => graph.getNode(id)?.parentId,
    );
    if (error) return { ok: false, error };

    const placed = this.placedNodes(placement);
    graph.batchUpdate(() => {
      for (const node of placed) {
        graph.addNode(node, node.parentId, placement.get(node.id)?.index);
      }
    });
    return { ok: true, rootIds: this.resultIds() };
  }

  private resultIds(): string[] {
    return this.forestRoots.map((root) => root.resultId);
  }

  /**
   * Prove the whole request can be honoured before any of it is.
   *
   * Three questions, and the first is asked of a different world than the other
   * two. Whether the SOURCES are still what was measured is a fact about the
   * canonical graph and is read there ({@link RootFingerprint}); whether every
   * placement names a root of THIS forest and a DESTINATION that resolves is a
   * fact about the world being written into, and is read through `parentOf`.
   */
  private preflight(
    placement: DuplicateForestPlacement,
    destinationParentOf: ParentLookup,
  ): DuplicateForestFailure | null {
    for (const root of this.fingerprints) {
      const placed = placement.has(root.resultId);
      for (const read of root.reads) {
        const current = this.sourceGraph.getNode(read.nodeId)?.parentId;
        if (current === undefined) {
          return { kind: 'stale-source', sourceId: read.nodeId };
        }
        // A placement replaces where this copy LANDS, and nothing else. Every
        // other link the root recorded is a precondition of the prepared node
        // itself and stays checked however the copy is placed.
        if (placed && read.role === 'destination') continue;
        if (current !== read.parentId) {
          return { kind: 'stale-source', sourceId: read.nodeId };
        }
      }
    }
    for (const resultId of placement.keys()) {
      if (!this.resultRootIds.has(resultId)) {
        return { kind: 'invalid-root-set', sourceIds: [resultId] };
      }
    }
    for (const root of this.fingerprints) {
      const placed = placement.get(root.resultId);
      const parentId = placed ? placed.parentId : root.defaultParentId;
      if (parentId !== null && destinationParentOf(parentId) === undefined) {
        return { kind: 'stale-source', sourceId: root.sourceId };
      }
    }
    return null;
  }

  /** The forest's nodes with each root's placement applied. */
  private placedNodes(
    placement: DuplicateForestPlacement,
  ): readonly BaseNode[] {
    if (placement.size === 0) return this.nodes;
    return this.nodes.map((node) => {
      const root = placement.get(node.id);
      if (!root) return node;
      const parented =
        node.parentId === root.parentId
          ? node
          : { ...node, parentId: root.parentId };
      if (!root.transform) return parented;
      return {
        ...parented,
        components: {
          ...parented.components,
          transform: { ...parented.components.transform, ...root.transform },
        },
      };
    });
  }
}

/**
 * Snapshot a duplicate of every requested source, without touching the graph.
 *
 * The request is normalized to its ANCESTOR-MINIMAL roots first: asking for a
 * frame and something inside it asks for one copy, not two, because the second
 * is already inside the first. Order follows the request.
 *
 * Per root:
 *  - a variant sitting directly inside its ComponentSet becomes an INSTANCE of
 *    that set and variant, placed as a sibling of the set (dragging a variant
 *    out of a set makes an instance, not a second variant);
 *  - anything else — including a whole ComponentSet, and an existing instance —
 *    becomes an independent deep clone with fresh ids, whose references to the
 *    copied subtree follow the copies while references outside it stay put.
 *
 * All-or-nothing: one failing root fails the request and prepares nothing.
 */
export function prepareDuplicateForest(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): PrepareDuplicateForestResult {
  return PreparedDuplicateForest.prepare(graph, sourceIds);
}

/**
 * The requested sources reduced to those with no requested ancestor, in
 * first-request order, or the failure that stops the whole request.
 */
function normalizeDuplicateRoots(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): DuplicateForestFailure | readonly BaseNode[] {
  const unique = [...new Set(sourceIds)];
  if (unique.length === 0) return { kind: 'invalid-root-set', sourceIds: [] };
  const sources = unique.map((sourceId) => graph.getNode(sourceId));
  const missingIndex = sources.findIndex((source) => source === undefined);
  if (missingIndex >= 0) {
    return { kind: 'missing-source', sourceId: unique[missingIndex]! };
  }
  const selected = new Set(unique);
  return sources.filter((source): source is BaseNode => {
    for (let parentId = source!.parentId; parentId; ) {
      if (selected.has(parentId)) return false;
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
    return true;
  });
}

function prepareRoot(
  graph: SceneGraphLike,
  source: BaseNode,
  identity: CloneIdentityContext,
): PrepareRootResult {
  return isComponentSetVariant(graph, source)
    ? prepareVariantAsInstance(graph, source)
    : prepareGeneric(graph, source, identity);
}

/**
 * Point every copy's component references at the copies, across the WHOLE
 * forest — one instance at a copied ComponentSet's own copy, an override's
 * layer path at the regenerated logical layers, an instance-swap value at the
 * copied component it swaps in.
 *
 * The identity maps are collected from every root FIRST and only then applied,
 * which is what makes a reference from one separately selected root into
 * another follow the copy rather than the original.
 *
 * Only STRUCTURALLY cloned nodes and regenerated logical layers go in. The
 * forest's semantic results — a variant root's instance above all — never do:
 * an instance is not a component definition, so nothing may be re-pointed at
 * one.
 */
function rewriteForestReferences(
  prepared: readonly PreparedRootNodes[],
  identity: CloneIdentityContext,
): readonly BaseNode[] {
  const maps = collectDuplicateIdentityMaps(
    prepared.flatMap((root) => root.cloned),
    identity,
  );
  return prepared.flatMap((root) =>
    root.nodes.map((node) => rewriteDuplicateNodeReferences(node, maps)),
  );
}

function prepareVariantAsInstance(
  graph: SceneGraphLike,
  variant: BaseNode,
): PrepareRootResult {
  // `isComponentSetVariant` already established both.
  const setId = variant.parentId!;
  const setNode = graph.getNode(setId)!;
  const targetParentId = setNode.parentId;

  // The variant is local to the Component Set, while its instance is a sibling
  // of that set. Bring the complete world affine into the sibling parent's
  // space, then reconstruct every stored model field from that one matrix.
  const variantWorld = nodeWorldAffine(graph, variant.id);
  const parentWorld = targetParentId
    ? nodeWorldAffine(graph, targetParentId)
    : IDENTITY_AFFINE;
  let inTargetParent: Affine2D;
  try {
    inTargetParent = concatAffine(invertAffine(parentWorld), variantWorld);
  } catch {
    // A singular parent affine has no inverse, so there is no finite placement the
    // sibling instance can use. Reject it before affine reconstruction.
    return { ok: false, error: singularPlacement(variant.id) };
  }
  const transform = transformComponentFromAffine(
    variant.components.transform,
    inTargetParent,
  );
  if (!transform) return { ok: false, error: singularPlacement(variant.id) };

  const instance = createInstanceNode({
    transform,
    componentSetId: setId,
    variantId: variant.id,
  });
  return {
    ok: true,
    prepared: {
      nodes: [{ ...instance, parentId: targetParentId }],
      // A fresh instance, not a clone of the variant: nothing here is a copy
      // of a node, so nothing in this forest may be re-pointed at it.
      cloned: [],
      reads: [
        // Whether the variant still belongs to the very set whose id is baked
        // into the instance above — not a fact about where the copy lands.
        { nodeId: variant.id, parentId: variant.parentId, role: 'identity' },
        // Where the instance lands as a sibling of that set, by default.
        { nodeId: setId, parentId: targetParentId, role: 'destination' },
      ],
    },
  };
}

function prepareGeneric(
  graph: SceneGraphLike,
  source: BaseNode,
  identity: CloneIdentityContext,
): PrepareRootResult {
  const cloned = cloneSubtreeWithIdentity(graph, source.id, identity);
  if (cloned.length === 0) {
    return {
      ok: false,
      error: { kind: 'missing-source', sourceId: source.id },
    };
  }
  // Every clone still carries SOURCE ids in its links and references; the whole
  // forest is re-pointed in one pass once every root has been prepared. The
  // root keeps its source's parent, which is where the copy lands by default —
  // a root's parent is never itself in the forest, since a root with a
  // requested ancestor normalized away.
  return {
    ok: true,
    prepared: {
      nodes: cloned.map(({ clone }) => clone),
      cloned,
      // The clone is a self-contained snapshot; the source's parent is only
      // where the copy lands by default.
      reads: [
        { nodeId: source.id, parentId: source.parentId, role: 'destination' },
      ],
    },
  };
}

function singularPlacement(sourceId: string): DuplicateForestFailure {
  return { kind: 'singular-placement', sourceId };
}

// ─── legacy per-id surface ───────────────────────────────────────────────────
// `prepareDuplicateNodes` + `addPreparedDuplicateNodes` keep the per-id,
// partial-success contract the renderer's alt-drag path still speaks. They are
// removed once that path moves onto the forest.

export interface PreparedDuplicateNodes {
  /** Root ids aligned with the requested source ids. */
  readonly newIds: readonly (string | null)[];
  /** Detached roots and descendants in parent-before-child insertion order. */
  readonly nodes: readonly BaseNode[];
}

/**
 * Duplicate one or more nodes in the scene, through the strict forest.
 *
 * Returns an array index-aligned with `nodeIds`. A slot holds the new root id
 * when that id IS a result root, and `null` when it is not — either because the
 * whole request failed (all-or-nothing: nothing is written and every slot is
 * null) or because the id normalized away under a requested ancestor, whose
 * copy already contains it.
 *
 * Does NOT wrap in any atomic transaction — callers are responsible for
 * grouping mutations into a single undo entry if desired.
 */
export function duplicateNodes(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): (string | null)[] {
  const prepared = prepareDuplicateForest(graph, nodeIds);
  if (!prepared.ok) return nodeIds.map(() => null);
  if (!prepared.prepared.materialize(graph, new Map()).ok) {
    return nodeIds.map(() => null);
  }
  const bySource = new Map(
    prepared.prepared.roots.map((root) => [root.sourceId, root.resultId]),
  );
  return nodeIds.map((id) => bySource.get(id) ?? null);
}

/**
 * Build duplicate snapshots without mutating the document graph, one per
 * requested id.
 *
 * @deprecated Use {@link prepareDuplicateForest}. This keeps the per-id,
 * partial-success shape for callers not yet migrated: no root normalization, a
 * `null` slot for a source that is missing or cannot be placed, and the rest of
 * the request prepared regardless.
 */
export function prepareDuplicateNodes(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): PreparedDuplicateNodes {
  const result: (string | null)[] = [];
  const nodes: BaseNode[] = [];
  for (const id of nodeIds) {
    const source = graph.getNode(id);
    if (!source) {
      result.push(null);
      continue;
    }
    // One identity context and one rewrite PER ROOT, unlike the forest. This
    // path does not normalize its request, so one id can be a descendant of
    // another and both are cloned; a shared identity map would then hold two
    // copies of the same source node and the last one written would win.
    const identity = createCloneIdentityContext('independent');
    const duplicate = prepareRoot(graph, source, identity);
    if (!duplicate.ok) {
      result.push(null);
      continue;
    }
    result.push(duplicate.prepared.nodes[0]!.id);
    nodes.push(...rewriteForestReferences([duplicate.prepared], identity));
  }
  return { newIds: result, nodes };
}

/**
 * Insert a previously prepared snapshot set into the supplied graph.
 * Prepared nodes are already independent snapshots; addNode serializes them
 * into fresh Yjs structures.
 *
 * @deprecated Use {@link PreparedDuplicateForest.materialize}.
 */
export function addPreparedDuplicateNodes(
  graph: SceneGraphLike,
  prepared: PreparedDuplicateNodes,
): void {
  for (const node of prepared.nodes) {
    graph.addNode(node, node.parentId);
  }
}
