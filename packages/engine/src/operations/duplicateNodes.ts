import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { OwnedLocalScene } from '../scene/LocalSceneView';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  deepCloneSubtree,
  isComponentSetVariant,
} from '../scene/componentHelpers';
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
 * Reads a node's parent link in the world a terminal act is about to write
 * into. `undefined` means the node is not there at all; `null` means it is at
 * the root. Each terminal validates against ITS OWN world — `materialize`
 * against the graph, `project` against the effective scene — so a forest
 * carried to a different page or a different document simply fails to resolve
 * its sources instead of writing into the wrong one.
 */
type ParentLookup = (id: string) => string | null | undefined;

/**
 * What the preparation READ, so a terminal act can prove it is still true.
 *
 * Existence plus the parent link, for every node whose parent link the
 * placement derivation depended on: each source root (its parent is where its
 * copy lands by default) and, for a direct variant, its ComponentSet as well
 * (the instance is placed as a SIBLING of the set, so the set's parent is part
 * of the measurement). Nothing else is fingerprinted — the prepared nodes are
 * snapshots taken at preparation time, and a source edited afterwards produces
 * an out-of-date copy, not an invalid one.
 */
type SourceFingerprints = ReadonlyMap<string, string | null>;

interface PreparedRootNodes {
  /** The root followed by its descendants, parents before children. */
  readonly nodes: readonly BaseNode[];
  /** `(nodeId, parentId)` pairs this preparation measured. */
  readonly reads: readonly (readonly [string, string | null])[];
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
  private readonly forestRoots: readonly DuplicateForestRoot[];
  private readonly nodes: readonly BaseNode[];
  private readonly fingerprints: SourceFingerprints;
  private readonly resultRootIds: ReadonlySet<string>;

  private constructor(
    roots: readonly DuplicateForestRoot[],
    nodes: readonly BaseNode[],
    fingerprints: SourceFingerprints,
  ) {
    this.forestRoots = roots;
    this.nodes = nodes;
    this.fingerprints = fingerprints;
    this.resultRootIds = new Set(roots.map((root) => root.resultId));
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

    const roots: DuplicateForestRoot[] = [];
    const nodes: BaseNode[] = [];
    const fingerprints = new Map<string, string | null>();
    for (const source of sources) {
      const result = prepareRoot(graph, source);
      if (!result.ok) return { ok: false, error: result.error };
      const root = result.prepared.nodes[0]!;
      roots.push({ sourceId: source.id, resultId: root.id });
      nodes.push(...result.prepared.nodes);
      for (const [id, parentId] of result.prepared.reads) {
        fingerprints.set(id, parentId);
      }
    }
    return {
      ok: true,
      prepared: new PreparedDuplicateForest(roots, nodes, fingerprints),
    };
  }

  /** The result roots, in normalized source order. */
  get roots(): readonly DuplicateForestRoot[] {
    return this.forestRoots;
  }

  /**
   * Add the whole forest to `overlay` as ghosts. The document graph is never
   * touched — this is what a live preview draws.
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
   * Prove the whole request can be honoured before any of it is. Two questions,
   * both asked of the world the terminal is about to write into: are the
   * sources still the nodes that were measured, and does every placement name a
   * root of THIS forest and a destination that still exists?
   */
  private preflight(
    placement: DuplicateForestPlacement,
    parentOf: ParentLookup,
  ): DuplicateForestFailure | null {
    for (const [id, parentId] of this.fingerprints) {
      // `undefined` (the node is gone) never equals a recorded `string | null`,
      // so one comparison covers both "gone" and "moved".
      if (parentOf(id) !== parentId) {
        return { kind: 'stale-source', sourceId: id };
      }
    }
    for (const resultId of placement.keys()) {
      if (!this.resultRootIds.has(resultId)) {
        return { kind: 'invalid-root-set', sourceIds: [resultId] };
      }
    }
    for (const root of this.forestRoots) {
      const parentId = placement.get(root.resultId)?.parentId;
      if (parentId != null && parentOf(parentId) === undefined) {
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
): PrepareRootResult {
  return isComponentSetVariant(graph, source)
    ? prepareVariantAsInstance(graph, source)
    : prepareGeneric(graph, source);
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
      reads: [
        [variant.id, variant.parentId],
        [setId, targetParentId],
      ],
    },
  };
}

function prepareGeneric(
  graph: SceneGraphLike,
  source: BaseNode,
): PrepareRootResult {
  const clones = deepCloneSubtree(graph, source.id, 'independent');
  if (clones.length === 0) {
    return {
      ok: false,
      error: { kind: 'missing-source', sourceId: source.id },
    };
  }
  // deepCloneSubtree returns root at index 0 with parentId=null; reparent to source's parent.
  const root: BaseNode = { ...clones[0]!, parentId: source.parentId };
  return {
    ok: true,
    prepared: {
      nodes: [root, ...clones.slice(1)],
      reads: [[source.id, source.parentId]],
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
    const duplicate = prepareRoot(graph, source);
    if (!duplicate.ok) {
      result.push(null);
      continue;
    }
    result.push(duplicate.prepared.nodes[0]!.id);
    nodes.push(...duplicate.prepared.nodes);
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
