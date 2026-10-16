import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import { readPublishedNativeRevision } from '../scene/SceneGraph';
import { isPublishedNodeSnapshot } from '../scene/nodeSnapshot';
import { filterAncestorMinimal } from '../scene/filterAncestorMinimal';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { OwnedLocalScene } from '../scene/LocalSceneView';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  withClonedSubtrees,
  type SubtreeCloner,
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
 * Why a duplicate could not be prepared, projected or materialized. Every kind
 * fails the WHOLE request: a forest is all-or-nothing.
 */
export type DuplicateForestFailure =
  | { readonly kind: 'missing-source'; readonly sourceId: string }
  | { readonly kind: 'invalid-root-set'; readonly sourceIds: readonly string[] }
  | { readonly kind: 'singular-placement'; readonly sourceId: string }
  | { readonly kind: 'stale-source'; readonly sourceId: string }
  | { readonly kind: 'already-materialized' };

/** One source root and the root the duplicate of it will have. */
export interface DuplicateForestRoot {
  readonly sourceId: string;
  readonly resultId: string;
  /**
   * The node the copy stands beside in its default parent: the source itself,
   * or — for a variant duplicated as an instance — its Component Set. A caller
   * placing the copy "right after the original" places it after this node.
   */
  readonly anchorId: string;
}

/**
 * Where one result root goes. `transform` overrides `x`/`y` only, in the
 * parent's local space; `index` is used by `materialize`, not by `project`.
 */
export interface DuplicateRootPlacement {
  /**
   * The caller must already have accepted this parent with
   * `canAcceptChildInGraph`: the forest writes it unchecked (its detached roots
   * are in no graph to check against). Omitting a placement is always safe.
   */
  readonly parentId: string | null;
  readonly index?: number;
  readonly transform?: Readonly<{ x: number; y: number }>;
}

/** Per-root placement, keyed by RESULT id: a gesture places the copy. */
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

export interface DuplicateForestProjectionOptions {
  /**
   * Fractional index of the last existing sibling under each ghost's parent;
   * ghosts chain `indexAfter` from it. The caller supplies it because an
   * `OwnedLocalScene` cannot read merged child order. Omit to add unindexed.
   */
  readonly lastSiblingIndex?: (parentId: string | null) => string | null;
  /**
   * Shapes each node (roots and descendants) before it becomes a ghost. Must
   * keep `id`; changing the parent link here has no effect.
   */
  readonly mapNode?: (node: BaseNode) => BaseNode;
}

/**
 * A node's parent link (`undefined` = absent, `null` = root), read from the
 * world being written into. Used only for placement destinations.
 */
type ParentLookup = (id: string) => string | null | undefined;

/**
 * `destination`: where the copy lands by default; an explicit placement excuses
 * it. `identity`: part of what the prepared node means (a variant's own set
 * parent), checked however the copy is placed.
 */
type FingerprintRole = 'destination' | 'identity';

/** One parent link the preparation measured, and why. */
interface FingerprintRead {
  readonly nodeId: string;
  readonly parentId: string | null;
  readonly role: FingerprintRole;
}

/**
 * What preparation read for one root, so a terminal act can prove it still
 * holds. Always checked against the CANONICAL graph, never an overlay: another
 * owner's preview reparent claim is not a document move.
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
   * The nodes this root structurally cloned. Empty for a direct variant: its
   * instance must never be the target of a re-pointed reference.
   */
  readonly cloned: readonly ClonedNode[];
  /** The parent links this preparation measured, each with its role. */
  readonly reads: readonly FingerprintRead[];
}

type PrepareRootResult =
  | { readonly ok: true; readonly prepared: PreparedRootNodes }
  | { readonly ok: false; readonly error: DuplicateForestFailure };

/**
 * An immutable set of copies awaiting one terminal act: `project` or
 * `materialize`. Both preflight everything before writing, and the nodes stay
 * private so no caller can place one copy without its siblings.
 */
export class PreparedDuplicateForest {
  /**
   * The graph the forest was prepared from, the authority on staleness. A
   * forest carried to another graph fails its staleness check there.
   */
  private readonly sourceGraph: SceneGraphLike;
  private readonly forestRoots: readonly DuplicateForestRoot[];
  private readonly nodes: readonly BaseNode[];
  private readonly fingerprints: readonly RootFingerprint[];
  private readonly resultRootIds: ReadonlySet<string>;
  private readonly resultNodeIds: readonly string[];
  /**
   * Set after a SUCCESSFUL write: a second write would hit `addNode`'s
   * duplicate-id throw. A refused preflight does not consume the forest.
   */
  private materialized = false;

  private constructor(
    sourceGraph: SceneGraphLike,
    fingerprints: readonly RootFingerprint[],
    nodes: readonly BaseNode[],
  ) {
    this.sourceGraph = sourceGraph;
    this.fingerprints = fingerprints;
    this.nodes = nodes;
    this.forestRoots = fingerprints.map(({ sourceId, resultId, reads }) => ({
      sourceId,
      resultId,
      // Every root records exactly one `destination` read: the node whose
      // parent the copy lands in by default.
      anchorId:
        reads.find((read) => read.role === 'destination')?.nodeId ?? sourceId,
    }));
    this.resultRootIds = new Set(fingerprints.map((root) => root.resultId));
    this.resultNodeIds = nodes.map((node) => node.id);
  }

  /** Private construction keeps fingerprints and nodes in agreement. */
  static prepare(
    graph: SceneGraphLike,
    sourceIds: readonly string[],
  ): PrepareDuplicateForestResult {
    const sources = normalizeDuplicateRoots(graph, sourceIds);
    if ('kind' in sources) return { ok: false, error: sources };

    // One identity context for the whole forest, so references between copied
    // roots can follow the copies.
    const identity = createCloneIdentityContext('independent');
    return withClonedSubtrees<PrepareDuplicateForestResult>(
      graph,
      identity,
      (clone) => {
        const fingerprints: RootFingerprint[] = [];
        const prepared: PreparedRootNodes[] = [];
        for (const source of sources) {
          const result = prepareRoot(graph, source, clone);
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
        const nodes = rewriteForestReferences(prepared, identity);
        assignNumberedNodeNames(graph, nodes);
        return {
          ok: true,
          prepared: new PreparedDuplicateForest(graph, fingerprints, nodes),
        };
      },
    );
  }

  /** The result roots, in normalized source order. */
  get roots(): readonly DuplicateForestRoot[] {
    return this.forestRoots;
  }

  /**
   * Every node id a terminal act writes, in insertion order. What the forest
   * PREPARED, not what survived; saves callers a per-node `getDescendants`
   * scan inside their transaction.
   */
  get nodeIds(): readonly string[] {
    return this.resultNodeIds;
  }

  /**
   * Add the whole forest to `overlay` as ghosts; the graph is untouched. Each
   * placement's parent must already be accepted by `canAcceptChildInGraph`.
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
   * Write the whole forest into the graph it was prepared from as one batch, or
   * nothing. Placement parents must be pre-accepted. Opens no atomic; one-shot.
   */
  materialize(
    graph: SceneGraphLike,
    placement: DuplicateForestPlacement,
  ): DuplicateForestApplyResult {
    if (this.materialized) {
      return { ok: false, error: { kind: 'already-materialized' } };
    }
    const error = this.preflight(
      placement,
      (id) => graph.getNode(id)?.parentId,
    );
    if (error) return { ok: false, error };

    const placed = this.placedNodes(placement).map((node) => ({ ...node }));
    // A preview can outlive another insertion or rename. Reserve the names
    // against the live page once for the entire forest before writing it.
    assignNumberedNodeNames(graph, placed);
    graph.batchUpdate(() => {
      for (const node of placed) {
        graph.addNode(node, node.parentId, placement.get(node.id)?.index);
      }
    });
    this.materialized = true;
    return { ok: true, rootIds: this.resultIds() };
  }

  private resultIds(): string[] {
    return this.forestRoots.map((root) => root.resultId);
  }

  /**
   * Prove the whole request can be honoured before any of it is. Sources are
   * checked against the canonical graph; destinations through `parentOf`.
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
        // A placement excuses only this root's `destination` link.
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
 * Snapshot a duplicate of each ancestor-minimal source without touching the
 * graph. A variant directly in its ComponentSet becomes an instance beside the
 * set; anything else is an independent deep clone. All-or-nothing.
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
  const nativeRoots = tryNativeDuplicateRoots(graph, unique, sources);
  if (nativeRoots !== undefined) return nativeRoots;
  const selected = new Set(unique);
  return sources.filter((source): source is BaseNode => {
    for (let parentId = source!.parentId; parentId; ) {
      if (selected.has(parentId)) return false;
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
    return true;
  });
}

/** Only protected, current native parent links may share ancestry answers.
 * Foreign/live readers retain their original reads; malformed native headers
 * and cycles decline before any answer escapes into preparation.
 */
function tryNativeDuplicateRoots(
  graph: SceneGraphLike,
  ids: readonly string[],
  sources: readonly (BaseNode | undefined)[],
): readonly BaseNode[] | undefined {
  const native = readPublishedNativeRevision(graph);
  if (!native?.complete) return undefined;
  const owned: BaseNode[] = [];
  for (let index = 0; index < sources.length; index++) {
    const source = sources[index];
    if (!source || !hasOwnedParent(source, ids[index]!)) return undefined;
    owned.push(source);
  }
  if (owned.every((node) => node.parentId === null)) return owned;
  const byId = new Map(owned.map((node) => [node.id, node]));
  const decline = Symbol();
  try {
    const roots = filterAncestorMinimal(
      ids,
      new Set(ids),
      (id) => id,
      (id) => {
        const node = byId.get(id) ?? graph.getNode(id);
        if (node && !hasOwnedParent(node, id)) throw decline;
        return node?.parentId ?? null;
      },
      () => {
        throw decline;
      },
    );
    const after = readPublishedNativeRevision(graph);
    if (after?.complete && after.version === native.version)
      return roots.map((id) => byId.get(id)!);
  } catch (error) {
    if (error !== decline) throw error;
  }
  return undefined;
}

function hasOwnedParent(node: BaseNode, queryId: string): boolean {
  return (
    isPublishedNodeSnapshot(node) &&
    node.id === queryId &&
    (node.parentId === null ||
      (typeof node.parentId === 'string' && node.parentId.length > 0))
  );
}

function prepareRoot(
  graph: SceneGraphLike,
  source: BaseNode,
  clone: SubtreeCloner,
): PrepareRootResult {
  return isComponentSetVariant(graph, source)
    ? prepareVariantAsInstance(graph, source)
    : prepareGeneric(source, clone);
}

/**
 * Re-point references across the WHOLE forest, collecting maps from every root
 * first so one copied root can reference another's copy.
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
      // A fresh instance, not a clone: nothing may be re-pointed at it.
      cloned: [],
      reads: [
        // The variant must still belong to the set baked into the instance.
        { nodeId: variant.id, parentId: variant.parentId, role: 'identity' },
        // Where the instance lands as a sibling of that set, by default.
        { nodeId: setId, parentId: targetParentId, role: 'destination' },
      ],
    },
  };
}

function prepareGeneric(
  source: BaseNode,
  clone: SubtreeCloner,
): PrepareRootResult {
  const cloned = clone(source.id);
  if (cloned.length === 0) {
    return {
      ok: false,
      error: { kind: 'missing-source', sourceId: source.id },
    };
  }
  // References still hold SOURCE ids; `rewriteForestReferences` fixes the
  // whole forest once every root is prepared.
  return {
    ok: true,
    prepared: {
      nodes: cloned.map(({ clone }) => clone),
      cloned,
      reads: [
        { nodeId: source.id, parentId: source.parentId, role: 'destination' },
      ],
    },
  };
}

function singularPlacement(sourceId: string): DuplicateForestFailure {
  return { kind: 'singular-placement', sourceId };
}
