import type { BaseNode, NodeId, SceneNodeSnapshot } from '../nodes/types';
import { captureLocalSceneWorkCounter } from './localSceneWork';
import {
  captureSceneReadComponents,
  isPublishedNodeSnapshot,
  publishNodeSnapshot,
} from './nodeSnapshot';
import type { SceneGraphLike } from './SceneGraphLike';
import {
  createCacheScope,
  devTrace,
  devTraceId,
  devTraceObjectId,
} from '@repo/shared';
import type {
  LocalSceneChange,
  LocalSceneChangeKind,
  LocalSceneChildEntry,
  LocalSceneComponentPatch,
  LocalSceneSize,
  LocalSceneOwnerOptions,
  LocalSceneOwnerRole,
  LocalSceneReadOptions,
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from './LocalSceneView';

export type { NodeId };

export type {
  LocalSceneChildEntry,
  LocalSceneComponentPatch,
  LocalSceneSize,
} from './LocalSceneView';

interface OwnerState {
  readonly ghosts: Map<NodeId, SceneNodeSnapshot>;
  readonly reparents: Map<NodeId, NodeId | null>;
  readonly overrides: Map<NodeId, LocalSceneComponentPatch>;
  readonly hidden: Set<NodeId>;
  readonly indices: Map<NodeId, string>;
  readonly reorders: Map<NodeId, string>;
}

interface PendingBatch {
  depth: number;
  readonly affectedIds: Set<NodeId>;
}

// Index only owned ghost destinations, never effective nodes or paint.
// Owner: one synchronous serializer attempt. Valid until any overlay mutation,
// including a pending owner batch. Capacity: current owners + their ghost IDs.
interface IndexedChildrenScope {
  readonly scope: ReturnType<typeof createCacheScope>;
  readonly byOwner: Map<
    OwnerState,
    Map<NodeId | null, SceneNodeSnapshot[]> | null
  >;
  readonly previous: IndexedChildrenScope | undefined;
}

const EMPTY_GHOSTS: readonly SceneNodeSnapshot[] = [];

function createOwnerState(): OwnerState {
  return {
    ghosts: new Map(),
    reparents: new Map(),
    overrides: new Map(),
    hidden: new Set(),
    indices: new Map(),
    reorders: new Map(),
  };
}

function stateIds(state: OwnerState): NodeId[] {
  return [
    ...new Set([
      ...state.ghosts.keys(),
      ...state.reparents.keys(),
      ...state.overrides.keys(),
      ...state.hidden,
      ...state.reorders.keys(),
    ]),
  ];
}

function stateIsEmpty(state: OwnerState): boolean {
  return (
    state.ghosts.size === 0 &&
    state.reparents.size === 0 &&
    state.overrides.size === 0 &&
    state.hidden.size === 0 &&
    state.reorders.size === 0
  );
}

/** Effective scene projection with explicit, independently releasable owners. */
const nativeLocalScenes = new WeakSet<object>();

export class LocalScene implements LocalSceneView {
  private readonly debugId = devTraceId('local-scene');
  private readonly ownerDebugIds = new Map<OverlayOwner, string>();
  private readonly owners = new Map<OverlayOwner, OwnerState>();
  private readonly ownerRoles = new Map<OverlayOwner, LocalSceneOwnerRole>();
  private readonly activeTokens = new Map<OverlayOwner, object>();
  private readonly batches = new Map<OverlayOwner, PendingBatch>();
  private readonly subscribers = new Set<(change: LocalSceneChange) => void>();
  private mainScene: SceneGraphLike;
  private revision = 0;
  private indexedChildrenScope: IndexedChildrenScope | undefined;

  /** Closed entry for serializers holding a foreign/duck overlay reader. */
  static withIndexedChildren<T>(value: object, action: () => T): T {
    if (!isNativeLocalScene(value)) return action();
    return capturedIndexedChildren.call(value, action) as T;
  }

  /** Share child discovery during one synchronous publication attempt. */
  withIndexedChildren<T>(action: () => T): T {
    if (this.owners.size === 0 || !hasNativeIndexedChildrenMethods(this))
      return action();
    const scope = createCacheScope();
    const byOwner = scope.map<
      OwnerState,
      Map<NodeId | null, SceneNodeSnapshot[]> | null
    >();
    scope.own(() => {
      for (const groups of byOwner.values()) groups?.clear();
    });
    const previous = this.indexedChildrenScope;
    this.indexedChildrenScope = { scope, byOwner, previous };
    try {
      return action();
    } finally {
      this.indexedChildrenScope = previous;
      scope.dispose();
    }
  }

  private invalidateIndexedChildren(): void {
    // Inner mutations revoke an enclosing scope too, even before batch emit.
    for (
      let context = this.indexedChildrenScope;
      context;
      context = context.previous
    ) {
      context.scope.clear();
    }
  }

  private prepareGhostChildIndex(
    context: IndexedChildrenScope,
    state: OwnerState,
  ): void {
    if (context.byOwner.has(state)) return;
    const workCounter = captureLocalSceneWorkCounter(this);
    const groups = new Map<NodeId | null, SceneNodeSnapshot[]>();
    for (const [queryId, ghost] of state.ghosts) {
      if (workCounter?.active) workCounter.values[1]! += 1;
      const id = Object.getOwnPropertyDescriptor(ghost, 'id');
      const parent = Object.getOwnPropertyDescriptor(ghost, 'parentId');
      // Native addGhost publishes own frozen headers. Malformed/raw aliases
      // stay on the original iterator without invoking a new user getter.
      if (
        !isPublishedNodeSnapshot(ghost) ||
        !id ||
        !('value' in id) ||
        typeof id.value !== 'string' ||
        id.value !== queryId ||
        !parent ||
        !('value' in parent) ||
        (parent.value !== null && typeof parent.value !== 'string')
      ) {
        context.byOwner.set(state, null);
        return;
      }
      let bucket = groups.get(parent.value);
      if (!bucket) {
        bucket = [];
        groups.set(parent.value, bucket);
      }
      bucket.push(ghost);
    }
    context.byOwner.set(state, groups);
  }

  /** Closed owner fact; foreign/subclass/overridden reads decline without getters. */
  static readNativeEmptyBase(value: object, graph: object): boolean {
    if (!isNativeLocalScene(value)) return false;
    for (const [name, method] of nativeLocalReadMethods) {
      if (
        Object.getOwnPropertyDescriptor(value, name) !== undefined ||
        Object.getOwnPropertyDescriptor(LocalScene.prototype, name)?.value !==
          method
      )
        return false;
    }
    return value.mainScene === graph && value.isEmpty();
  }

  /** Identify the canonical graph behind this overlay during canvas rebinding. */
  isBasedOn(graph: object): boolean {
    return this.mainScene === graph;
  }

  constructor(mainScene: SceneGraphLike) {
    if (new.target === LocalScene) nativeLocalScenes.add(this);
    this.mainScene = mainScene;
    devTrace('local-scene.created', () => ({
      localSceneId: this.debugId,
      mainScene: devTraceObjectId(mainScene as object, 'graph'),
    }));
  }

  forOwner(
    owner: OverlayOwner,
    options?: LocalSceneOwnerOptions,
  ): OwnedLocalScene {
    const existingRole = this.ownerRoles.get(owner);
    if (existingRole !== undefined && options && existingRole !== options.role)
      throw new Error(
        'LocalScene owner role conflicts with active registration',
      );
    if (existingRole === undefined)
      this.ownerRoles.set(owner, options?.role ?? 'normal');
    const ownerId = this.ownerDebugId(owner);
    let token = this.activeTokens.get(owner);
    if (!token) {
      token = {};
      this.activeTokens.set(owner, token);
    }
    const assertActive = (): void => {
      if (this.activeTokens.get(owner) !== token)
        throw new Error('OwnedLocalScene capability was released');
    };
    const capability: OwnedLocalScene = {
      owner,
      getEffectiveNode: (id) => this.getEffectiveNode(id),
      getEffectiveParent: (id) => this.getEffectiveParent(id),
      isEmpty: () => {
        const state = this.owners.get(owner);
        return state === undefined || stateIsEmpty(state);
      },
      batch: (action) => {
        assertActive();
        this.batch(owner, action);
      },
      addGhost: (ghost, parentId, index) => {
        assertActive();
        this.addGhost(owner, ghost, parentId, index);
      },
      remove: (id) => {
        assertActive();
        this.remove(owner, id);
      },
      overrideNode: (id, patch) => {
        assertActive();
        this.overrideNode(owner, id, patch);
      },
      replaceOverride: (id, patch) => {
        assertActive();
        this.replaceOverride(owner, id, patch);
      },
      releaseOverride: (id) => {
        assertActive();
        this.releaseOverride(owner, id);
      },
      reparent: (id, parentId, index) => {
        assertActive();
        this.reparent(owner, id, parentId, index);
      },
      releaseReparent: (id) => {
        assertActive();
        this.releaseReparent(owner, id);
      },
      reorder: (id, index) => {
        assertActive();
        this.reorder(owner, id, index);
      },
      releaseReorder: (id) => {
        assertActive();
        this.releaseReorder(owner, id);
      },
      setHidden: (id, hidden) => {
        assertActive();
        this.setHidden(owner, id, hidden);
      },
      clear: () => {
        if (this.activeTokens.get(owner) !== token) return;
        this.releaseOwner(owner);
      },
    };
    devTrace('local-scene.owner-acquired', () => ({
      localSceneId: this.debugId,
      ownerId,
      capability: devTraceObjectId(capability as object, 'overlay'),
      reusedToken: this.activeTokens.get(owner) === token,
    }));
    return Object.freeze(capability);
  }

  releaseOwner(owner: OverlayOwner): void {
    this.invalidateIndexedChildren();
    const state = this.owners.get(owner);
    const affectedIds = state ? stateIds(state) : [];
    devTrace('local-scene.owner-release.begin', () => ({
      localSceneId: this.debugId,
      ownerId: this.ownerDebugId(owner),
      affectedIds,
      sizeBefore: this.size(),
    }));
    this.owners.delete(owner);
    this.batches.delete(owner);
    this.activeTokens.delete(owner);
    this.ownerRoles.delete(owner);
    if (affectedIds.length > 0) this.emit(owner, 'release', affectedIds);
    devTrace('local-scene.owner-release.end', () => ({
      localSceneId: this.debugId,
      ownerId: this.ownerDebugId(owner),
      sizeAfter: this.size(),
    }));
  }

  private state(owner: OverlayOwner): OwnerState {
    let state = this.owners.get(owner);
    if (!state) {
      state = createOwnerState();
      this.owners.set(owner, state);
    }
    return state;
  }

  private batch(owner: OverlayOwner, action: () => void): void {
    const pending = this.batches.get(owner) ?? {
      depth: 0,
      affectedIds: new Set<NodeId>(),
    };
    pending.depth += 1;
    this.batches.set(owner, pending);
    try {
      action();
    } finally {
      pending.depth -= 1;
      if (pending.depth === 0) {
        this.batches.delete(owner);
        if (pending.affectedIds.size > 0)
          this.emit(owner, 'batch', [...pending.affectedIds]);
      }
    }
  }

  private record(
    owner: OverlayOwner,
    kind: LocalSceneChangeKind,
    affectedIds: readonly NodeId[],
  ): void {
    this.invalidateIndexedChildren();
    const pending = this.batches.get(owner);
    if (pending) {
      for (const id of affectedIds) pending.affectedIds.add(id);
      return;
    }
    this.emit(owner, kind, affectedIds);
  }

  private emit(
    owner: OverlayOwner | null,
    kind: LocalSceneChangeKind,
    affectedIds: readonly NodeId[],
  ): void {
    this.invalidateIndexedChildren();
    const change: LocalSceneChange = Object.freeze({
      revision: ++this.revision,
      owner,
      kind,
      affectedIds: Object.freeze([...new Set(affectedIds)]),
    });
    for (const listener of this.subscribers) {
      try {
        listener(change);
      } catch (error) {
        console.error('[LocalScene] subscriber threw', error);
      }
    }
  }

  private addGhost(
    owner: OverlayOwner,
    ghost: BaseNode,
    parentId: NodeId | null,
    index?: string,
  ): void {
    devTrace('local-scene.add-ghost.begin', () => ({
      localSceneId: this.debugId,
      ownerId: this.ownerDebugId(owner),
      nodeId: ghost.id,
      type: ghost.type,
      parentId,
      transform: ghost.components.transform,
      mainSceneHasNode: this.mainScene.getNode(ghost.id) !== undefined,
    }));
    const snapshot = publishNodeSnapshot({
      ...ghost,
      parentId,
      components: captureSceneReadComponents(ghost.components),
    });
    // The original raw ghost.id is read again after insertion. Its getter can
    // reenter a child read, or throw before record(), so revoke before the
    // first owned mutation while keeping every original read in its phase.
    this.invalidateIndexedChildren();
    const state = this.state(owner);
    state.ghosts.set(snapshot.id, snapshot);
    if (index === undefined) state.indices.delete(ghost.id);
    else state.indices.set(ghost.id, index);
    this.record(owner, 'add-ghost', [ghost.id]);
    devTrace('local-scene.add-ghost.end', () => ({
      localSceneId: this.debugId,
      ownerId: this.ownerDebugId(owner),
      nodeId: ghost.id,
      effectiveExists: this.getEffectiveNode(ghost.id) !== undefined,
      size: this.size(),
    }));
  }

  private remove(owner: OverlayOwner, id: NodeId): void {
    const state = this.owners.get(owner);
    if (!state) return;
    const affected = new Set<NodeId>();
    const removeGhostTree = (ghostId: NodeId): void => {
      for (const candidate of [...state.ghosts.values()]) {
        if (candidate.parentId === ghostId) removeGhostTree(candidate.id);
      }
      if (state.ghosts.delete(ghostId)) affected.add(ghostId);
      state.indices.delete(ghostId);
      for (const [realId, parentId] of [...state.reparents]) {
        if (parentId === ghostId) {
          state.reparents.delete(realId);
          state.indices.delete(realId);
          affected.add(realId);
        }
      }
    };
    if (state.ghosts.has(id)) removeGhostTree(id);
    else {
      if (state.reparents.delete(id)) affected.add(id);
      if (state.overrides.delete(id)) affected.add(id);
      if (state.hidden.delete(id)) affected.add(id);
      if (state.reorders.delete(id)) affected.add(id);
      state.indices.delete(id);
    }
    if (stateIsEmpty(state)) this.owners.delete(owner);
    if (affected.size > 0) this.record(owner, 'remove', [...affected]);
  }

  private overrideNode(
    owner: OverlayOwner,
    id: NodeId,
    patch: LocalSceneComponentPatch,
  ): void {
    const state = this.owners.get(owner);
    const ghost = state?.ghosts.get(id);
    if (ghost) {
      devTrace('local-scene.override-ghost', () => ({
        localSceneId: this.debugId,
        ownerId: this.ownerDebugId(owner),
        nodeId: id,
        patchKeys: Object.keys(patch),
        transform: patch.transform,
      }));
      const snapshot = publishNodeSnapshot({
        ...ghost,
        components: captureSceneReadComponents(
          mergeComponentPatches(ghost.components, patch),
        ) as BaseNode['components'],
      });
      state!.ghosts.set(id, snapshot);
      this.record(owner, 'override', [id]);
      return;
    }
    if (!this.mainScene.getNode(id)) {
      devTrace('local-scene.override-missing-node', () => ({
        localSceneId: this.debugId,
        ownerId: this.ownerDebugId(owner),
        nodeId: id,
      }));
      return;
    }
    const current = state?.overrides.get(id);
    const snapshot = captureSceneReadComponents(
      current ? mergeComponentPatches(current, patch) : { ...patch },
      true,
    );
    this.state(owner).overrides.set(id, snapshot);
    this.record(owner, 'override', [id]);
  }

  private replaceOverride(
    owner: OverlayOwner,
    id: NodeId,
    patch: LocalSceneComponentPatch,
  ): void {
    const entries = Object.entries(patch).filter(
      ([, value]) =>
        value !== undefined &&
        !(
          value &&
          Object.getPrototypeOf(value) === Object.prototype &&
          Object.keys(value).length === 0
        ),
    );
    const current = this.owners.get(owner)?.overrides.get(id);
    if (entries.length === 0) {
      this.releaseOverride(owner, id);
      return;
    }
    if (!this.mainScene.getNode(id)) return;
    const next = Object.fromEntries(entries) as LocalSceneComponentPatch;
    if (patchesEqual(current, next)) return;
    this.state(owner).overrides.set(id, copyPatch(next));
    this.record(owner, 'override', [id]);
  }

  private releaseOverride(owner: OverlayOwner, id: NodeId): void {
    const state = this.owners.get(owner);
    if (!state?.overrides.delete(id)) return;
    if (stateIsEmpty(state)) this.owners.delete(owner);
    this.record(owner, 'override', [id]);
  }

  private reparent(
    owner: OverlayOwner,
    id: NodeId,
    parentId: NodeId | null,
    index?: string,
  ): void {
    if (parentId !== null && !this.getEffectiveNode(parentId)) {
      throw new Error(`LocalScene.reparent: unknown parent '${parentId}'`);
    }
    const state = this.state(owner);
    const ghost = state.ghosts.get(id);
    if (ghost) {
      state.ghosts.set(id, publishNodeSnapshot({ ...ghost, parentId }));
    } else {
      if (!this.mainScene.getNode(id)) return;
      state.reparents.set(id, parentId);
    }
    if (index === undefined) state.indices.delete(id);
    else state.indices.set(id, index);
    this.record(owner, 'reparent', [id]);
  }

  private releaseReparent(owner: OverlayOwner, id: NodeId): void {
    const state = this.owners.get(owner);
    if (!state?.reparents.delete(id)) return;
    state.indices.delete(id);
    if (stateIsEmpty(state)) this.owners.delete(owner);
    this.record(owner, 'reparent', [id]);
  }

  private reorder(owner: OverlayOwner, id: NodeId, index: string): void {
    const state = this.state(owner);
    if (state.ghosts.has(id)) state.indices.set(id, index);
    else {
      if (!this.mainScene.getNode(id)) return;
      state.reorders.set(id, index);
    }
    this.record(owner, 'reorder', [id]);
  }

  private releaseReorder(owner: OverlayOwner, id: NodeId): void {
    const state = this.owners.get(owner);
    if (!state?.reorders.delete(id)) return;
    if (stateIsEmpty(state)) this.owners.delete(owner);
    this.record(owner, 'reorder', [id]);
  }

  private setHidden(owner: OverlayOwner, id: NodeId, hidden: boolean): void {
    if (!this.mainScene.getNode(id)) return;
    const state = hidden ? this.state(owner) : this.owners.get(owner);
    if (!state) return;
    const changed = hidden ? !state.hidden.has(id) : state.hidden.has(id);
    if (!changed) return;
    if (hidden) state.hidden.add(id);
    else state.hidden.delete(id);
    if (stateIsEmpty(state)) this.owners.delete(owner);
    this.record(owner, 'visibility', [id]);
  }

  /** One streaming order for all projections; normal order remains first write. */
  private statesExcluding(
    excluded?: OverlayOwner,
    normalOnly = false,
  ): IterableIterator<OwnerState> {
    if (
      this.owners.size === 0 ||
      (this.owners.size === 1 && excluded === undefined && !normalOnly)
    )
      return this.owners.values();
    return this.orderedStatesExcluding(excluded, normalOnly);
  }

  private *orderedStatesExcluding(
    excluded?: OverlayOwner,
    normalOnly = false,
  ): IterableIterator<OwnerState> {
    if (!normalOnly) {
      for (const [owner, state] of this.owners)
        if (
          owner !== excluded &&
          this.ownerRoles.get(owner) === 'derived-background'
        )
          yield state;
    }
    for (const [owner, state] of this.owners)
      if (
        owner !== excluded &&
        this.ownerRoles.get(owner) !== 'derived-background'
      )
        yield state;
  }

  private effectiveGhost(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): SceneNodeSnapshot | undefined {
    let result: SceneNodeSnapshot | undefined;
    for (const state of this.statesExcluding(excluded, normalOnly))
      result = state.ghosts.get(id) ?? result;
    return result;
  }

  private isHiddenByAny(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): boolean {
    for (const state of this.statesExcluding(excluded, normalOnly)) {
      if (state.hidden.has(id)) return true;
    }
    return false;
  }

  *getEffectiveNodes(): IterableIterator<SceneNodeSnapshot> {
    const committed = this.mainScene.getAllNodes();
    for (const id of committed.keys()) {
      const node = this.getEffectiveNode(id);
      if (node) yield node;
    }
    for (const id of this.ghostIds()) {
      if (committed.has(id)) continue;
      const node = this.getEffectiveNode(id);
      if (node) yield node;
    }
  }

  getEffectiveNode(id: NodeId): SceneNodeSnapshot | undefined {
    return this.getEffectiveNodeInternal(id);
  }

  getEffectiveNodeExcluding(
    id: NodeId,
    owner: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): SceneNodeSnapshot | undefined {
    return this.getEffectiveNodeInternal(id, owner, options?.normalOnly);
  }

  getEffectiveParent(id: NodeId): NodeId | null | undefined {
    return this.getEffectiveParentInternal(id);
  }

  getEffectiveParentExcluding(
    id: NodeId,
    owner: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): NodeId | null | undefined {
    return this.getEffectiveParentInternal(id, owner, options?.normalOnly);
  }

  /** Renderer-facing name retained because the return value is explicitly an id. */
  getEffectiveParentId(id: NodeId): NodeId | null | undefined {
    return this.getEffectiveParent(id);
  }

  private getEffectiveParentInternal(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): NodeId | null | undefined {
    const ghost = this.effectiveGhost(id, excluded, normalOnly);
    if (ghost) return ghost.parentId;
    let claim: NodeId | null | undefined;
    for (const state of this.statesExcluding(excluded, normalOnly)) {
      if (state.reparents.has(id)) claim = state.reparents.get(id)!;
    }
    if (claim !== undefined) return claim;
    return this.mainScene.getNode(id)?.parentId;
  }

  getEffectiveChildEntries(
    parentId: NodeId | null,
  ): readonly LocalSceneChildEntry[] {
    return this.childEntries(parentId);
  }

  getEffectiveChildrenExcluding(
    parentId: NodeId | null,
    owner: OverlayOwner,
  ): readonly NodeId[] {
    return this.childEntries(parentId, owner).map((entry) => entry.id);
  }

  private childEntries(
    parentId: NodeId | null,
    excluded?: OverlayOwner,
  ): readonly LocalSceneChildEntry[] {
    if (parentId !== null && this.isHiddenByAny(parentId, excluded)) return [];
    // Child merging makes several passes over the same owner order. Materialize
    // once at this boundary; single-node reads above remain streaming.
    const states = [...this.statesExcluding(excluded)];
    const workCounter = captureLocalSceneWorkCounter(this);
    const membership = this.indexedChildrenScope;
    const membershipToken = membership?.scope.capture();
    const eligibleMembership =
      membership !== undefined &&
      (parentId === null || typeof parentId === 'string') &&
      hasNativeIndexedChildrenMethods(this);
    if (eligibleMembership) {
      for (const state of states)
        this.prepareGhostChildIndex(membership, state);
    }
    const reparented = new Set<NodeId>();
    for (const state of states)
      for (const id of state.reparents.keys()) reparented.add(id);
    const entries = new Map<NodeId, LocalSceneChildEntry>();
    for (const entry of this.mainScene.getChildEntries(parentId)) {
      if (reparented.has(entry.id) || this.isHiddenByAny(entry.id, excluded))
        continue;
      const node = this.getEffectiveNodeInternal(entry.id, excluded);
      if (!node) continue;
      let index = entry.index;
      for (const state of states) index = state.reorders.get(entry.id) ?? index;
      entries.set(entry.id, { id: entry.id, index, node });
    }
    // The committed child/override reads above can mutate the overlay or
    // replace methods. Decline only the remaining discovery phase, retaining
    // this query's original states and callback order; never restart the read.
    const currentMembership =
      eligibleMembership &&
      this.indexedChildrenScope === membership &&
      membership.scope.isCurrent(membershipToken!) &&
      hasNativeIndexedChildrenMethods(this);
    for (const state of states) {
      const groups = currentMembership
        ? membership.byOwner.get(state)
        : undefined;
      const candidates =
        groups == null
          ? state.ghosts.values()
          : (groups.get(parentId) ?? EMPTY_GHOSTS);
      for (const ghost of candidates) {
        if (workCounter?.active) workCounter.values[0]! += 1;
        if (
          this.effectiveGhost(ghost.id, excluded) !== ghost ||
          ghost.parentId !== parentId
        )
          continue;
        entries.set(ghost.id, {
          id: ghost.id,
          index: state.indices.get(ghost.id) ?? '',
          node: ghost,
        });
      }
    }
    for (const state of states) {
      for (const [id, claimedParent] of state.reparents) {
        if (
          claimedParent !== parentId ||
          this.getEffectiveParentInternal(id, excluded) !== parentId
        )
          continue;
        const node = this.getEffectiveNodeInternal(id, excluded);
        if (!node) continue;
        entries.set(id, { id, index: state.indices.get(id) ?? '', node });
      }
    }
    return [...entries.values()].sort((left, right) =>
      left.index < right.index ? -1 : left.index > right.index ? 1 : 0,
    );
  }

  private getEffectiveNodeInternal(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): SceneNodeSnapshot | undefined {
    const ghost = this.effectiveGhost(id, excluded, normalOnly);
    if (ghost) return ghost;
    if (this.isHiddenByAny(id, excluded, normalOnly)) return undefined;
    const real = this.mainScene.getNode(id);
    if (!real) return undefined;
    let components: LocalSceneComponentPatch = real.components;
    let changed = false;
    for (const state of this.statesExcluding(excluded, normalOnly)) {
      const patch = state.overrides.get(id);
      if (!patch) continue;
      components = mergeComponentPatches(components, patch);
      changed = true;
    }
    return changed
      ? publishNodeSnapshot({
          ...real,
          components: (isPublishedNodeSnapshot(real)
            ? components
            : captureSceneReadComponents(components)) as BaseNode['components'],
        })
      : real;
  }

  getNode(id: NodeId): SceneNodeSnapshot | undefined {
    return this.effectiveGhost(id);
  }

  getNodeLive(id: NodeId): SceneNodeSnapshot | undefined {
    return this.getNode(id);
  }

  hasGhost(id: NodeId): boolean {
    return this.effectiveGhost(id) !== undefined;
  }

  ghostIds(): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.ghosts.keys()) ids.add(id);
    }
    return ids.values();
  }

  isReparented(id: NodeId): boolean {
    for (const state of this.statesExcluding()) {
      if (state.reparents.has(id)) return true;
    }
    return false;
  }

  reparentedIds(): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.reparents.keys()) ids.add(id);
    }
    return ids.values();
  }

  isOverridden(id: NodeId): boolean {
    for (const state of this.statesExcluding()) {
      if (state.overrides.has(id)) return true;
    }
    return false;
  }

  overriddenIds(): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.overrides.keys()) ids.add(id);
    }
    return ids.values();
  }

  isHidden(id: NodeId): boolean {
    return this.isHiddenByAny(id);
  }

  hiddenIds(): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.hidden.keys()) ids.add(id);
    }
    return ids.values();
  }

  isReordered(id: NodeId): boolean {
    for (const state of this.statesExcluding()) {
      if (state.reorders.has(id)) return true;
    }
    return false;
  }

  reorderedIds(): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.reorders.keys()) ids.add(id);
    }
    return ids.values();
  }

  isEmpty(): boolean {
    return [...this.owners.values()].every(stateIsEmpty);
  }

  getEffectiveChildIds(parentId: NodeId | null): readonly NodeId[] {
    // Transform/component previews cannot alter hierarchy or sibling order.
    // Keep the committed graph's reference-stable child list in that common
    // case, including a multi-selection drag with hundreds of overrides.
    for (const state of this.statesExcluding()) {
      if (
        state.ghosts.size ||
        state.reparents.size ||
        state.hidden.size ||
        state.reorders.size
      ) {
        return this.getEffectiveChildEntries(parentId).map(({ id }) => id);
      }
    }
    return this.mainScene.getChildIds(parentId);
  }

  size(): LocalSceneSize {
    const result = {
      ghosts: 0,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    };
    for (const state of this.statesExcluding()) {
      result.ghosts += state.ghosts.size;
      result.reparents += state.reparents.size;
      result.overrides += state.overrides.size;
      result.hidden += state.hidden.size;
      result.reorders += state.reorders.size;
    }
    return result;
  }

  /** Release every overlay owner and invalidate all outstanding capabilities. */
  clearAll(): void {
    this.invalidateIndexedChildren();
    const affected = [...new Set([...this.owners.values()].flatMap(stateIds))];
    const hadOwners = this.activeTokens.size > 0;
    this.owners.clear();
    this.batches.clear();
    this.activeTokens.clear();
    this.ownerRoles.clear();
    if (affected.length > 0 || hadOwners) this.emit(null, 'release', affected);
  }

  rebind(mainScene: SceneGraphLike): void {
    if (mainScene === this.mainScene) return;
    this.invalidateIndexedChildren();
    const affected = [...new Set([...this.owners.values()].flatMap(stateIds))];
    devTrace('local-scene.rebind', () => ({
      localSceneId: this.debugId,
      previousGraph: devTraceObjectId(this.mainScene as object, 'graph'),
      nextGraph: devTraceObjectId(mainScene as object, 'graph'),
      affectedIds: affected,
      sizeBefore: this.size(),
    }));
    this.mainScene = mainScene;
    this.owners.clear();
    this.batches.clear();
    this.activeTokens.clear();
    this.ownerRoles.clear();
    this.emit(null, 'rebind', affected);
  }

  private ownerDebugId(owner: OverlayOwner): string {
    const existing = this.ownerDebugIds.get(owner);
    if (existing) return existing;
    const id = devTraceId('overlay-owner');
    this.ownerDebugIds.set(owner, id);
    return id;
  }

  subscribe(listener: (change: LocalSceneChange) => void): () => void {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  handleRealNodeRemoved(realId: NodeId): void {
    this.invalidateIndexedChildren();
    const affected = new Set<NodeId>();
    for (const [owner, state] of this.owners) {
      if (state.reparents.delete(realId)) affected.add(realId);
      if (state.overrides.delete(realId)) affected.add(realId);
      if (state.hidden.delete(realId)) affected.add(realId);
      if (state.reorders.delete(realId)) affected.add(realId);
      state.indices.delete(realId);
      for (const ghost of [...state.ghosts.values()]) {
        if (ghost.parentId === realId) {
          state.ghosts.delete(ghost.id);
          state.indices.delete(ghost.id);
          affected.add(ghost.id);
        }
      }
      if (stateIsEmpty(state)) this.owners.delete(owner);
    }
    if (affected.size > 0) this.emit(null, 'canonical-remove', [...affected]);
  }
}

function mergeComponentPatches(
  left: LocalSceneComponentPatch,
  right: LocalSceneComponentPatch,
): LocalSceneComponentPatch {
  const result: Record<string, unknown> = { ...left };
  for (const [key, value] of Object.entries(right)) {
    const previous = result[key];
    result[key] =
      previous !== undefined &&
      value !== undefined &&
      typeof previous === 'object' &&
      typeof value === 'object' &&
      !Array.isArray(previous) &&
      !Array.isArray(value)
        ? { ...(previous as object), ...(value as object) }
        : value;
  }
  return result as LocalSceneComponentPatch;
}

/** Value equality for sparse plain component data; opaque model objects stay identity-based. */
function patchesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object')
    return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (
    !Array.isArray(left) &&
    (Object.getPrototypeOf(left) !== Object.prototype ||
      Object.getPrototypeOf(right) !== Object.prototype)
  )
    return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      patchesEqual(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
  );
}

function copyPatch<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyPatch) as T;
  if (
    value &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  )
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, copyPatch(entry)]),
    ) as T;
  return value;
}

const nativeLocalReadMethods = [
  ['isEmpty', LocalScene.prototype.isEmpty],
  ['isBasedOn', LocalScene.prototype.isBasedOn],
  ['getEffectiveNode', LocalScene.prototype.getEffectiveNode],
  ['getEffectiveParent', LocalScene.prototype.getEffectiveParent],
  ['getEffectiveParentId', LocalScene.prototype.getEffectiveParentId],
  ['getEffectiveChildEntries', LocalScene.prototype.getEffectiveChildEntries],
] as const;

function isNativeLocalScene(value: object): value is LocalScene {
  return nativeLocalScenes.has(value);
}

// Closed implementation witness. Read replacement/accessor behavior
// keeps the old scan; no arbitrary graph, node or opaque component is cached.
const indexedChildrenMethods = [
  'withIndexedChildren',
  'statesExcluding',
  'orderedStatesExcluding',
  'effectiveGhost',
  'isHiddenByAny',
  'getEffectiveNodeInternal',
  'getEffectiveParentInternal',
  'childEntries',
  'record',
  'emit',
  'state',
  'addGhost',
  'remove',
  'overrideNode',
  'releaseOverride',
  'reparent',
  'releaseReparent',
  'reorder',
  'releaseReorder',
  'setHidden',
  'forOwner',
  'releaseOwner',
  'clearAll',
  'rebind',
  'handleRealNodeRemoved',
  'prepareGhostChildIndex',
  'invalidateIndexedChildren',
].map(
  (name) =>
    [
      name,
      Object.getOwnPropertyDescriptor(LocalScene.prototype, name)?.value,
    ] as const,
);
const allIndexedChildrenMethods = [
  ...nativeLocalReadMethods,
  ...indexedChildrenMethods,
];
const capturedIndexedChildren = LocalScene.prototype.withIndexedChildren;

function hasNativeIndexedChildrenMethods(value: LocalScene): boolean {
  if (
    !isNativeLocalScene(value) ||
    Object.getPrototypeOf(value) !== LocalScene.prototype
  )
    return false;
  for (const [name, method] of allIndexedChildrenMethods) {
    if (
      Object.getOwnPropertyDescriptor(value, name) !== undefined ||
      Object.getOwnPropertyDescriptor(LocalScene.prototype, name)?.value !==
        method
    )
      return false;
  }
  return true;
}
