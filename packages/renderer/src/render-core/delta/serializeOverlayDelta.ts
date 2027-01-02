import { visitSceneHierarchy, type LocalScene } from '@repo/engine/scene';
import { textBodyRevision, type BaseNode } from '@repo/engine/nodes';
import { OPS } from '../generated/deltaLayoutV2';
import {
  encodeRecords,
  type EncodeContext,
  type RecordV2,
} from './encodeDeltaBuffer';
import { arraysEqual, preserveReceiverRootOrder } from './deltaWireRegistry';
import { DeltaArrivals } from './DeltaArrivals';
import { orderedEffectiveChildEntries } from '../preview/mergeLocalScene';

/**
 * What the overlay diff last emitted for one overlay-affected id: its effective
 * parent, non-position content and XY. Matching all three across frames means
 * the entry is unchanged and is skipped.
 */
export interface OverlayEmitState {
  readonly parent: string | null;
  /** `null` for a hidden id, whose effective node is undefined. */
  readonly content: OverlayContent | null;
  readonly position?: { readonly x: number; readonly y: number };
}

/**
 * One effective node as the diff compares it. A node is an immutable read, so
 * its key waits until something is compared with it. Only a text body can be
 * edited under the node that holds it: one edited since equals nothing.
 */
class OverlayContent {
  private readonly node: BaseNode;
  private readonly bodyRevision: number | undefined;
  private key: string | undefined;

  constructor(node: BaseNode) {
    this.node = node;
    this.bodyRevision = bodyRevisionOf(node);
  }

  equals(other: OverlayContent): boolean {
    return this.keyOf() === other.keyOf();
  }

  private keyOf(): string {
    return (this.key ??=
      bodyRevisionOf(this.node) === this.bodyRevision
        ? overlayContentKey(this.node)
        : uniqueKey(this.node));
  }
}

function bodyRevisionOf(node: BaseNode): number | undefined {
  const text = node.components.text;
  return text && textBodyRevision(text.doc);
}

/**
 * A cheap content key for an effective node: the change detector for the
 * overlay diff. X/Y are compared separately so a witnessed root translation
 * can preserve the receiver's remaining fields. All other components and the
 * node type remain in this deep key, bounded by the node's own size.
 *
 * Text components carry a `Y.XmlFragment` (`doc`) that JSON-stringifies to an
 * opaque/cyclic value. Replace only that handle with its deterministic JSON
 * value before comparing, so an unchanged active text overlay stays a cache
 * hit while real document edits still change the key.
 */
function overlayContentKey(node: BaseNode): string {
  try {
    const components = {
      ...node.components,
      transform: { ...node.components.transform, x: 0, y: 0 },
    };
    const text = components.text;
    if (text !== undefined) {
      return JSON.stringify({
        type: node.type,
        components: {
          ...components,
          text: { ...text, doc: text.doc.toJSON() },
        },
      });
    }
    return JSON.stringify({ type: node.type, components });
  } catch {
    return uniqueKey(node);
  }
}

/** A key equal to no other. */
function uniqueKey(node: BaseNode): string {
  return `\u0000nonjson:${node.id}:${overlayKeyCounter++}`;
}

/** Monotonic counter backing the always-changed content-key fallback. */
let overlayKeyCounter = 1;

/** Whether the overlay currently diverges the merged view from the graph. */
export function overlayActive(localScene: LocalScene): boolean {
  return !localScene.isEmpty();
}

/**
 * Build the current overlay-affected emit snapshot: every ghost + every
 * reparented / overridden / hidden / reordered real id → its effective parent
 * and its content. O(overlay).
 */
export function snapshotOverlayEmit(
  localScene: LocalScene,
): Map<string, OverlayEmitState> {
  const out = new Map<string, OverlayEmitState>();
  for (const id of localScene.ghostIds()) addEmitState(localScene, out, id);
  for (const id of localScene.reparentedIds())
    addEmitState(localScene, out, id);
  for (const id of localScene.overriddenIds())
    addEmitState(localScene, out, id);
  for (const id of localScene.hiddenIds()) addEmitState(localScene, out, id);
  for (const id of localScene.reorderedIds()) addEmitState(localScene, out, id);
  return out;
}

/**
 * What one overlay diff compares: the entries of the current snapshot that may
 * differ from the previous one, the ids that left the overlay, and the
 * snapshot to keep for the next frame.
 */
interface OverlayDiffPlan {
  /** Current entries that may differ from `overlayPrev`, in emission order. */
  readonly candidates: Iterable<readonly [string, OverlayEmitState]>;
  /** Ids of `overlayPrev` no longer overlay-affected, in `overlayPrev` order. */
  readonly left: Iterable<string>;
  /** Whether `id` is overlay-affected now. */
  has(id: string): boolean;
  /** The current snapshot; called once the diff has been encoded. */
  commit(): Map<string, OverlayEmitState>;
}

/** Every entry of a freshly taken snapshot is a candidate. O(overlay). */
function fullOverlayPlan(
  localScene: LocalScene,
  overlayPrev: ReadonlyMap<string, OverlayEmitState>,
): OverlayDiffPlan {
  const current = snapshotOverlayEmit(localScene);
  return {
    candidates: current,
    left: [...overlayPrev.keys()].filter((id) => !current.has(id)),
    has: (id) => current.has(id),
    commit: () => current,
  };
}

/**
 * The previous snapshot carried forward by re-reading only `changedIds`. An
 * overlay id's effective parent and content change only with its own
 * LocalScene state or its committed node, and both arrive in the changed set,
 * so every other entry is still exact and cannot differ. The diff therefore
 * visits only the changed ids: O(changed). A page whose derived geometry keeps
 * thousands of private boxes used to copy and compare all of them on every
 * frame: a camera gesture allocated ~0.4 MB a frame at 10k nodes, enough to
 * bring WebKit's full collection (hundreds of ms on the main thread) every
 * few seconds. `previous` is updated in place on commit.
 */
function carriedOverlayPlan(
  localScene: LocalScene,
  previous: Map<string, OverlayEmitState>,
  changedIds: ReadonlySet<string>,
  committedChanged: ReadonlySet<string>,
): OverlayDiffPlan {
  const next = new Map<string, OverlayEmitState>();
  const leaving: string[] = [];
  for (const id of changedIds) {
    if (isOverlayAffected(localScene, id)) addEmitState(localScene, next, id);
    else if (previous.has(id)) leaving.push(id);
  }
  // Order as a copied snapshot would have it: kept entries in their previous
  // order, then the re-read ones in changed order.
  const candidates: (readonly [string, OverlayEmitState])[] = [];
  for (const id of committedChanged) {
    const state = previous.get(id);
    if (state !== undefined && !changedIds.has(id))
      candidates.push([id, state]);
  }
  for (const entry of next) candidates.push(entry);
  const leavingSet = new Set(leaving);
  return {
    candidates,
    // Several ids leaving at once is rare (a released preview), and their
    // restore order follows the previous snapshot's.
    left:
      leaving.length > 1
        ? [...previous.keys()].filter((id) => leavingSet.has(id))
        : leaving,
    has: (id) => next.has(id) || (!changedIds.has(id) && previous.has(id)),
    commit: () => {
      for (const id of changedIds) previous.delete(id);
      for (const [id, state] of next) previous.set(id, state);
      return previous;
    },
  };
}

function isOverlayAffected(localScene: LocalScene, id: string): boolean {
  return (
    localScene.hasGhost(id) ||
    localScene.isReparented(id) ||
    localScene.isOverridden(id) ||
    localScene.isHidden(id) ||
    localScene.isReordered(id)
  );
}

function addEmitState(
  localScene: LocalScene,
  out: Map<string, OverlayEmitState>,
  id: string,
): void {
  if (out.has(id)) return;
  const node = localScene.getEffectiveNode(id);
  out.set(
    id,
    node === undefined
      ? { parent: null, content: null }
      : emitStateOf(node, localScene.getEffectiveParentId(id) ?? null),
  );
}

function emitStateOf(node: BaseNode, parent: string | null): OverlayEmitState {
  const { x, y } = node.components.transform;
  return { parent, content: new OverlayContent(node), position: { x, y } };
}

function sameContent(a: OverlayEmitState, b: OverlayEmitState): boolean {
  return a.content === null || b.content === null
    ? a.content === b.content
    : a.content.equals(b.content);
}

function sameEmitState(a: OverlayEmitState, b: OverlayEmitState): boolean {
  return (
    a.parent === b.parent &&
    a.position?.x === b.position?.x &&
    a.position?.y === b.position?.y &&
    sameContent(a, b)
  );
}

/** Inputs the overlay diff threads through its record/reconcile helpers. */
export interface OverlayContext {
  /** Definitions of other pages refreshed this frame, ahead of their users. */
  dependencyRecords: RecordV2[];
  encodeContext: EncodeContext;
  localScene: LocalScene;
  /** The prior frame's overlay-affected emit snapshot (diffed against). */
  overlayPrev: Map<string, OverlayEmitState>;
  /** The committed-graph dirty-pull (already drained + dependent-expanded). */
  committedChanged: ReadonlySet<string>;
  /**
   * Those of `committedChanged` only a preview changed, whose record says
   * nothing but their own effective node: one the mirror already holds as it
   * reads now is not sent again. A drag in a long list gives every child a new
   * place in the order at each step, and most of them stay as they are.
   */
  previewOnly?: ReadonlySet<string>;
  /**
   * Nodes that were only repainted, as they read now: the mirror holds the
   * rest of each, so their fills say all. Not among `committedChanged`.
   */
  repainted?: ReadonlyMap<string, BaseNode>;
  /** Whether the mirror holds the committed graph as it reads now. */
  holdsCommitted?: boolean;
  /**
   * Everything that changed since `overlayPrev` was taken: LocalScene ids and
   * the committed dirty-pull. Absent when `overlayPrev` cannot be carried
   * forward (no snapshot yet, a rebind), which re-keys the whole overlay.
   */
  overlayChanged?: ReadonlySet<string>;
  /**
   * Put the component an instance draws on the wire when another page owns it
   * and the mirror does not hold it yet. Called ahead of every UPSERT.
   */
  installForeignSource: (node: BaseNode, records: RecordV2[]) => void;
  /**
   * Whether foreign definitions contribute live receiver roots outside this
   * scene. Asked where it matters: this diff may install the first one.
   */
  hasForeignRoots: () => boolean;
  /**
   * Tells whether the mirror holds a layer as part of a component of another
   * page: one that left this scene for it was sent with it already.
   */
  heldByDefinitions: () => (id: string) => boolean;
  /** Acknowledged prior publication, unchanged source revision and no structural previews. */
  allowRootPositions?: boolean;
  /** Staged nodes to send now, parents first (see `core/arrivalStaging`). */
  stagedSlice?: readonly string[];
  /** Staged and not on the wire yet: they arrive only with their slice. */
  isWithheld?: (id: string) => boolean;
}

/** What the overlay diff hands back: the delta bytes + the next-frame state. */
export interface OverlayResult {
  buffer: ArrayBuffer;
  /** Exact records encoded into `buffer`, for revision bookkeeping. */
  records: readonly RecordV2[];
  /** Effective ids this diff re-emitted, restored or re-read; unchanged overlay entries are not listed. */
  affectedIds: ReadonlySet<string>;
  overlayPrev: Map<string, OverlayEmitState>;
  overlayWasActive: boolean;
}

/**
 * INCREMENTAL OVERLAY DIFF (task 9b.1). Emits an O(overlay) delta while the
 * overlay is active, never re-bulking the untouched committed scene.
 *
 * Two id sources are processed this frame:
 * 1. The overlay-affected ids, ghosts + reparented/overridden/hidden/reordered
 *    reals, read straight from `LocalScene`'s introspection iterators. Each is
 *    diffed against `overlayPrev` (its last-emitted effective parent + content
 *    key): new/changed → UPSERT at the EFFECTIVE parent; an id that LEFT the
 *    overlay-affected set → restored to its committed state (or REMOVE for a
 *    vanished ghost / a now-hidden node).
 * 2. The committed-graph dirty-pull (`committedChanged`): a committed edit can
 *    still land mid-overlay. Each changed id is re-emitted via its EFFECTIVE
 *    (merge-applied) node so an override layered on it survives.
 *
 * Every UPSERT serializes `getEffectiveNode(id)` under `getEffectiveParentId(id)`,
 * the SAME merge the bulk path's `mergedEntries` performs, so the merge
 * semantics (override deep-merge, effective parent, instance-kind C.7) are
 * identical; only the SELECTION of what to emit differs.
 *
 * Child order is reconciled ONLY for parents whose effective child set changed
 * (`reconcileEffectiveChildOrder` reads `getEffectiveChildEntries`).
 */
export function serializeOverlayIncremental(
  ctx: OverlayContext,
): OverlayResult {
  const { encodeContext, localScene, overlayPrev, committedChanged } = ctx;
  const { registry } = encodeContext;

  const records = ctx.dependencyRecords;
  const affectedParents = new Set<string | null>();
  /** Ids newly arrived under each parent, in UPSERT emission order. */
  const arrivals = new DeltaArrivals(registry);
  /** Ids no longer in the merged scene. */
  const departed: string[] = [];

  // The CURRENT overlay-affected set + its emit state.
  const plan = ctx.overlayChanged
    ? carriedOverlayPlan(
        localScene,
        overlayPrev,
        ctx.overlayChanged,
        committedChanged,
      )
    : fullOverlayPlan(localScene, overlayPrev);

  /** Ids whose effective node this diff re-emitted, restored or re-read. */
  const considered = new Set<string>(committedChanged);

  /**
   * Whether the mirror holds `id` as it reads `now`: as the last diff sent it,
   * or, for one entering the overlay, as its committed node.
   */
  const isHeld = (id: string, now: OverlayEmitState): boolean => {
    if (
      !ctx.previewOnly?.has(id) ||
      !registry.isEmitted(id) ||
      (registry.parentOf.get(id) ?? null) !== now.parent
    )
      return false;
    const sent = overlayPrev.get(id);
    if (sent !== undefined) return sameEmitState(sent, now);
    if (!ctx.holdsCommitted) return false;
    const committed = encodeContext.graph.getNode(id);
    return (
      committed !== undefined &&
      sameEmitState(emitStateOf(committed, committed.parentId), now)
    );
  };

  // ── 0. Staged slice: one record each, no descendant sweep. ────────────
  for (const id of ctx.stagedSlice ?? []) {
    const node = localScene.getEffectiveNode(id);
    if (node === undefined || registry.isEmitted(id)) continue;
    const parent = localScene.getEffectiveParentId(id) ?? null;
    if (parent !== null && !registry.isEmitted(parent)) continue;
    ctx.installForeignSource(node, records);
    records.push({ op: OPS.UPSERT, node, parentId: parent });
    arrivals.record(id, parent);
    affectedParents.add(parent);
    considered.add(id);
  }

  // ── 1. Overlay-affected ids: new / changed / unchanged. ────────────────
  for (const [id, state] of plan.candidates) {
    if (ctx.repainted?.has(id)) continue;
    if (ctx.isWithheld?.(id)) continue;
    const prev = overlayPrev.get(id);
    if (
      prev !== undefined &&
      sameEmitState(prev, state) &&
      !committedChanged.has(id)
    ) {
      continue; // identical to last frame. Nothing to emit.
    }
    considered.add(id);
    if (isHeld(id, state)) {
      affectedParents.add(state.parent);
      continue;
    }
    if (
      ctx.allowRootPositions &&
      prev?.position &&
      state.position &&
      prev.parent === null &&
      state.parent === null &&
      registry.isEmitted(id) &&
      registry.parentOf.get(id) === null &&
      !ctx.hasForeignRoots() &&
      sameContent(prev, state)
    ) {
      const node = localScene.getEffectiveNode(id);
      if (
        node &&
        node.components.instance === undefined &&
        node.components.children?.flexLayout === undefined
      ) {
        records.push({ op: OPS.POSITION, node, parentId: null });
        continue;
      }
    }
    emitEffectiveUpsert(ctx, id, records, arrivals, affectedParents, departed);
  }

  // ── 2. Ids that LEFT the overlay-affected set this frame. ──────────────
  const left = new Set(plan.left);
  for (const id of left) {
    if (ctx.repainted?.has(id)) continue;
    if (ctx.isWithheld?.(id)) continue;
    considered.add(id);
    const node = ctx.previewOnly?.has(id)
      ? localScene.getEffectiveNode(id)
      : undefined;
    if (node && isHeld(id, emitStateOf(node, node.parentId))) {
      affectedParents.add(node.parentId);
      continue;
    }
    emitEffectiveUpsert(ctx, id, records, arrivals, affectedParents, departed);
  }

  // ── 3. Committed-graph dirty-pull (a committed edit landing mid-overlay).
  for (const nodeId of committedChanged) {
    // Already handled via the overlay pass.
    if (plan.has(nodeId) || left.has(nodeId)) continue;
    if (ctx.isWithheld?.(nodeId)) continue;
    emitEffectiveUpsert(
      ctx,
      nodeId,
      records,
      arrivals,
      affectedParents,
      departed,
    );
  }

  // Last, as in the committed diff: a layer that moved out of a departed
  // parent has left it on the reader by now, and keeps its id and children.
  const isInDefinition =
    departed.length > 0 ? ctx.heldByDefinitions() : undefined;
  for (const id of departed) {
    const removeId = registry.internedId(id);
    if (removeId === undefined || !registry.isEmitted(id)) continue;
    if (isInDefinition?.(id)) continue;
    affectedParents.add(registry.parentOf.get(id) ?? null);
    records.push({ op: OPS.REMOVE, removeId });
    registry.retireSubtree(id);
  }
  // A repainted layer inside one of them left with it.
  for (const node of ctx.repainted?.values() ?? [])
    if (registry.isEmitted(node.id)) records.push({ op: OPS.FILLS, node });

  for (const parent of affectedParents) {
    reconcileEffectiveChildOrder(
      ctx,
      parent,
      arrivals.childrenOf(parent),
      records,
    );
  }

  // Commit this frame's overlay snapshot + active-state for the next diff.
  const overlayWasActive = overlayActive(localScene);
  const buffer = encodeRecords(records, 0, encodeContext);
  const emitted = plan.commit();
  for (const [id, node] of ctx.repainted ?? [])
    if (isOverlayAffected(localScene, id))
      emitted.set(id, emitStateOf(node, registry.parentOf.get(id) ?? null));
    else emitted.delete(id);
  return {
    buffer,
    records,
    affectedIds: considered,
    overlayPrev: emitted,
    overlayWasActive,
  };
}

/**
 * UPSERT a node at its EFFECTIVE parent (the merge the bulk path performs).
 * A hidden node's effective node is undefined → it joins `departed`, whose
 * REMOVEs (recursive in the pool) the caller sends after every move.
 * On a (re)arrival to the merged scene, any not-yet-interned descendants are
 * re-emitted (an unhide / reparent-back surfaces only the root).
 */
function emitEffectiveUpsert(
  ctx: OverlayContext,
  id: string,
  records: RecordV2[],
  arrivals: DeltaArrivals,
  affectedParents: Set<string | null>,
  departed: string[],
): void {
  if (arrivals.includes(id)) return;
  const { localScene } = ctx;
  const { registry } = ctx.encodeContext;
  const node = localScene.getEffectiveNode(id);
  if (node === undefined) {
    // Hidden (or otherwise gone from the merged view).
    departed.push(id);
    return;
  }
  const parent = localScene.getEffectiveParentId(id) ?? null;
  const wasEmitted = registry.isEmitted(id);
  const oldParent = registry.parentOf.get(id) ?? null;

  ctx.installForeignSource(node, records);
  records.push({ op: OPS.UPSERT, node, parentId: parent });

  if (!wasEmitted || oldParent !== parent) {
    if (wasEmitted) affectedParents.add(oldParent);
    affectedParents.add(parent);
    arrivals.record(id, parent);
    if (!wasEmitted)
      emitUninternedEffectiveDescendants(
        ctx,
        id,
        records,
        arrivals,
        affectedParents,
      );
  } else {
    // Same parent: index may have shifted; reconcile detects divergence.
    affectedParents.add(parent);
  }
  if (localScene.getEffectiveChildEntries(id).length > 0) {
    affectedParents.add(id);
  }
}

/**
 * DFS sweep under a freshly-arrived node, emitting every not-yet-interned
 * EFFECTIVE descendant (reads `getEffectiveChildEntries` so hides / ghost
 * children are honored). The overlay mirror of `emitUninternedDescendants`.
 */
function emitUninternedEffectiveDescendants(
  ctx: OverlayContext,
  parentId: string,
  records: RecordV2[],
  arrivals: DeltaArrivals,
  affectedParents: Set<string | null>,
): void {
  const { localScene } = ctx;
  const { registry } = ctx.encodeContext;
  visitSceneHierarchy(
    orderedEffectiveChildEntries(localScene, parentId),
    (entry, parent) => {
      const effectiveParent = parent?.id ?? parentId;
      if (!registry.isEmitted(entry.id)) {
        ctx.installForeignSource(entry.node, records);
        records.push({
          op: OPS.UPSERT,
          node: entry.node,
          parentId: effectiveParent,
        });
        arrivals.record(entry.id, effectiveParent);
        affectedParents.add(effectiveParent);
      }
      return orderedEffectiveChildEntries(localScene, entry.id);
    },
  );
}

/**
 * REORDER reconcile against the EFFECTIVE child order (the merged view), used
 * by the overlay diff. Mirrors `reconcileChildOrder` but reads the actual
 * order from `getEffectiveChildEntries` (which applies ghost / reparent /
 * reorder / hide) instead of the committed `getChildIds`.
 */
function reconcileEffectiveChildOrder(
  ctx: OverlayContext,
  parent: string | null,
  arrived: readonly string[] | undefined,
  records: RecordV2[],
): void {
  const { localScene } = ctx;
  const { registry } = ctx.encodeContext;
  if (parent !== null && !registry.isEmitted(parent)) {
    registry.childOrder.delete(parent);
    return;
  }

  const actual = orderedEffectiveChildEntries(localScene, parent)
    .map((e) => e.id)
    .filter(
      (id) => registry.isEmitted(id) && registry.parentOf.get(id) === parent,
    );

  const cached = registry.childOrder.get(parent) ?? [];
  const predicted = cached.filter(
    (id) => registry.isEmitted(id) && registry.parentOf.get(id) === parent,
  );
  const predictedSet = new Set(predicted);
  for (const id of arrived ?? []) {
    if (!predictedSet.has(id)) {
      predicted.push(id);
      predictedSet.add(id);
    }
  }

  const receiverOrder =
    parent === null && ctx.hasForeignRoots()
      ? preserveReceiverRootOrder(actual, predicted)
      : actual;
  if (!arraysEqual(receiverOrder, predicted)) {
    records.push({
      op: OPS.REORDER,
      parent: parent === null ? 0 : registry.intern(parent),
      childIds: receiverOrder.map((id) => registry.intern(id)),
    });
  }
  registry.childOrder.set(parent, receiverOrder);
}
