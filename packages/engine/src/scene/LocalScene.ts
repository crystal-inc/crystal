import { OverlayPlacements } from './OverlayPlacements';
import { LayeredMap } from '../collections/LayeredMap';
import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import { safeEmit } from '../crdt/observerDispatch';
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
  readonly ghosts: OverlayPlacements<BaseNode>;
  readonly reparents: OverlayPlacements<NodeId | null>;
  readonly overrides: Map<NodeId, LocalSceneComponentPatch>;
  readonly hidden: Set<NodeId>;
  readonly indices: Map<NodeId, string>;
  readonly reorders: Map<NodeId, string>;
}

function hiddenAmong(states: readonly OwnerState[], id: NodeId): boolean {
  for (const state of states) if (state.hidden.has(id)) return true;
  return false;
}

/** Effective sibling order: stable by fractional index string. */
function byChildIndex(
  left: LocalSceneChildEntry,
  right: LocalSceneChildEntry,
): number {
  return left.index < right.index ? -1 : left.index > right.index ? 1 : 0;
}

type ComponentKey = keyof NodeComponents;

/** Changed ids, each with the components its overrides touched; `null` when
 * more than an override changed it. */
type AffectedNodes = Map<NodeId, Set<ComponentKey> | null>;

function noteAffected(
  affected: AffectedNodes,
  id: NodeId,
  components: Iterable<ComponentKey> | undefined,
): void {
  const known = affected.get(id);
  if (known === null) return;
  if (components === undefined) affected.set(id, null);
  else if (known === undefined) affected.set(id, new Set(components));
  else for (const key of components) known.add(key);
}

interface PendingBatch {
  depth: number;
  readonly affected: AffectedNodes;
}

function createOwnerState(): OwnerState {
  return {
    ghosts: new OverlayPlacements((node) => node.parentId),
    reparents: new OverlayPlacements((parent) => parent),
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

/** What releasing everything `state` holds changes. */
function stateNodes(state: OwnerState): AffectedNodes {
  const affected: AffectedNodes = new Map();
  for (const id of stateIds(state)) {
    const patch =
      state.ghosts.has(id) ||
      state.reparents.has(id) ||
      state.hidden.has(id) ||
      state.reorders.has(id)
        ? undefined
        : state.overrides.get(id);
    noteAffected(affected, id, patch && componentsOf(patch));
  }
  return affected;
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
  /**
   * Merged effective nodes for the unfiltered read. Owner: this projection.
   * A node's entry depends only on what the owners hold for that id, so a
   * mutation drops the ids it reports (`record` / `emit`) and leaves the rest
   * standing; the canonical node it was merged from must also still be the
   * graph's node. Capacity: one entry per node an owner touches and something
   * read; an untouched node's read is the committed node and is not cached.
   * A permanent derived-background layer holds an override for every node the
   * canvas lays out, and chrome, geometry and an agent edit's snapshot of the
   * old scene read the whole page through it on every edit: dropping them all
   * for one changed node re-merged every one of those patches.
   */
  private readonly readScope = createCacheScope();
  private readonly effectiveReads = this.readScope.map<
    NodeId,
    { readonly real: BaseNode | undefined; readonly node: BaseNode | undefined }
  >();
  /** Effective parents, on the same terms. */
  private readonly effectiveParents = this.readScope.map<
    NodeId,
    {
      readonly real: BaseNode | undefined;
      readonly parentId: NodeId | null | undefined;
    }
  >();

  /** Closed owner fact; foreign/subclass/overridden reads decline without getters. */
  static readNativeEmptyBase(value: LocalSceneView, graph: object): boolean {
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
      ownerId: this.ownerDebugId(owner),
      capability: devTraceObjectId(capability as object, 'overlay'),
      reusedToken: this.activeTokens.get(owner) === token,
    }));
    return Object.freeze(capability);
  }

  releaseOwner(owner: OverlayOwner): void {
    const state = this.owners.get(owner);
    const affected: AffectedNodes = state ? stateNodes(state) : new Map();
    devTrace('local-scene.owner-release.begin', () => ({
      localSceneId: this.debugId,
      ownerId: this.ownerDebugId(owner),
      affectedIds: [...affected.keys()],
      sizeBefore: this.size(),
    }));
    this.owners.delete(owner);
    this.batches.delete(owner);
    this.activeTokens.delete(owner);
    this.ownerRoles.delete(owner);
    if (affected.size > 0) {
      this.forgetReads([...affected.keys()]);
      this.announce(owner, 'release', affected);
    }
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
      affected: new Map(),
    };
    pending.depth += 1;
    this.batches.set(owner, pending);
    try {
      action();
    } finally {
      pending.depth -= 1;
      if (pending.depth === 0) {
        this.batches.delete(owner);
        // Each write forgot its own reads as it landed.
        if (pending.affected.size > 0)
          this.announce(owner, 'batch', pending.affected);
      }
    }
  }

  private record(
    owner: OverlayOwner,
    kind: LocalSceneChangeKind,
    affectedIds: readonly NodeId[],
    /** Given for an override alone: the components it touched. */
    components?: readonly ComponentKey[],
  ): void {
    this.forgetReads(affectedIds);
    const pending = this.batches.get(owner);
    const affected: AffectedNodes = pending?.affected ?? new Map();
    for (const id of affectedIds) noteAffected(affected, id, components);
    if (!pending) this.announce(owner, kind, affected);
  }

  /** Whether reads answer exactly what `getRevision` has counted. False while
   * an owner's batch is open, whose writes are already read. */
  readsMatchRevision(): boolean {
    return this.batches.size === 0;
  }

  /**
   * Advances with every announced overlay change. A reader holding derived
   * state compares it instead of subscribing; a write inside an open batch is
   * announced, and counted, when that batch closes.
   */
  getRevision(): number {
    return this.revision;
  }

  private forgetReads(affectedIds: readonly NodeId[]): void {
    // Finding a wide change's reads one by one (a released drag of a large
    // selection) pays only when far more reads are left standing.
    const held = Math.max(this.effectiveReads.size, this.effectiveParents.size);
    if (held === 0) return;
    if (affectedIds.length > 1 && affectedIds.length * 4 >= held) {
      this.readScope.clear();
      return;
    }
    for (const id of affectedIds) {
      this.effectiveReads.delete(id);
      this.effectiveParents.delete(id);
    }
  }

  private emit(
    owner: OverlayOwner | null,
    kind: LocalSceneChangeKind,
    affectedIds: readonly NodeId[],
  ): void {
    this.forgetReads(affectedIds);
    this.announce(
      owner,
      kind,
      new Map(affectedIds.map((id) => [id, null] as const)),
    );
  }

  private announce(
    owner: OverlayOwner | null,
    kind: LocalSceneChangeKind,
    affected: AffectedNodes,
  ): void {
    const touched = new Map<NodeId, ReadonlySet<ComponentKey>>();
    for (const [id, components] of affected)
      if (components !== null) touched.set(id, components);
    const change: LocalSceneChange = Object.freeze({
      revision: ++this.revision,
      owner,
      kind,
      affectedIds: Object.freeze([...affected.keys()]),
      ...(touched.size > 0 ? { touched } : {}),
    });
    safeEmit(this.subscribers, change, '[LocalScene] subscriber threw');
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
    const state = this.state(owner);
    state.ghosts.set(
      ghost.id,
      ghost.parentId === parentId ? ghost : { ...ghost, parentId },
    );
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
    if (state.ghosts.has(id)) {
      const pending = [id];
      const descendants = new Set<NodeId>();
      while (pending.length) {
        const ghostId = pending.pop()!;
        if (descendants.has(ghostId)) continue;
        descendants.add(ghostId);
        for (const child of state.ghosts.childrenOf(ghostId))
          pending.push(child);
      }
      // Release child claims before their parent, in authored sibling order.
      for (const ghostId of [...descendants].reverse()) {
        state.ghosts.delete(ghostId);
        affected.add(ghostId);
        state.indices.delete(ghostId);
        for (const realId of state.reparents.childrenOf(ghostId)) {
          state.reparents.delete(realId);
          state.indices.delete(realId);
          affected.add(realId);
        }
      }
    } else {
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
    const state = this.state(owner);
    const ghost = state.ghosts.get(id);
    if (ghost) {
      devTrace('local-scene.override-ghost', () => ({
        localSceneId: this.debugId,
        ownerId: this.ownerDebugId(owner),
        nodeId: id,
        patchKeys: Object.keys(patch),
        transform: patch.transform,
      }));
      state.ghosts.set(id, {
        ...ghost,
        components: mergeComponentPatches(
          ghost.components,
          patch,
        ) as BaseNode['components'],
      });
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
    const current = state.overrides.get(id);
    state.overrides.set(
      id,
      current ? mergeComponentPatches(current, patch) : { ...patch },
    );
    this.record(owner, 'override', [id], componentsOf(patch));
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
    const changed = componentsOf({ ...current, ...next }).filter(
      (key) => !patchesEqual(current?.[key], next[key]),
    );
    if (changed.length === 0) return;
    this.state(owner).overrides.set(id, copyPatch(next));
    this.record(owner, 'override', [id], changed);
  }

  private releaseOverride(owner: OverlayOwner, id: NodeId): void {
    const state = this.owners.get(owner);
    const patch = state?.overrides.get(id);
    if (!state || !patch) return;
    state.overrides.delete(id);
    if (stateIsEmpty(state)) this.owners.delete(owner);
    this.record(owner, 'override', [id], componentsOf(patch));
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
      state.ghosts.set(id, { ...ghost, parentId });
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

  /** One order for all projections: derived backgrounds, then the normal
   * owners by their first write. */
  private statesExcluding(
    excluded?: OverlayOwner,
    normalOnly = false,
  ): readonly OwnerState[] {
    const background: OwnerState[] = [];
    const normal: OwnerState[] = [];
    for (const [owner, state] of this.owners) {
      if (owner === excluded) continue;
      if (this.ownerRoles.get(owner) !== 'derived-background')
        normal.push(state);
      else if (!normalOnly) background.push(state);
    }
    return background.length === 0 ? normal : [...background, ...normal];
  }

  private effectiveGhost(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): BaseNode | undefined {
    let result: BaseNode | undefined;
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

  *getEffectiveNodes(): IterableIterator<BaseNode> {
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

  getEffectiveNodeCount(): number | undefined {
    let count = this.mainScene.getNodeCount?.();
    if (count === undefined) return;
    const membership = new Set<NodeId>();
    for (const state of this.owners.values()) {
      for (const id of state.ghosts.keys()) membership.add(id);
      for (const id of state.hidden) membership.add(id);
    }
    for (const id of membership) {
      count +=
        Number(!!this.getEffectiveNode(id)) -
        Number(!!this.mainScene.getNode(id));
    }
    return count;
  }

  getEffectiveNodeMap(): LayeredMap<NodeId, BaseNode> {
    // A committed node reads differently through the overlay only when an
    // owner hides it, overrides it or ghosts over it; every other entry is
    // the committed node itself, read through the layer without a copy.
    const nodes = LayeredMap.over(this.mainScene.getAllNodes());
    const touched = new Set<NodeId>();
    const ghosts = new Set<NodeId>();
    for (const state of this.statesExcluding()) {
      for (const id of state.hidden.keys()) touched.add(id);
      for (const id of state.overrides.keys()) touched.add(id);
      for (const id of state.ghosts.keys()) ghosts.add(id);
    }
    for (const id of touched) {
      if (ghosts.has(id) || !nodes.has(id)) continue;
      const node = this.getEffectiveNode(id);
      if (node) nodes.set(id, node);
      else nodes.delete(id);
    }
    // A ghost over a committed id keeps that place; the others follow.
    for (const id of ghosts) {
      const node = this.getEffectiveNode(id);
      if (node) nodes.set(id, node);
      else nodes.delete(id);
    }
    return nodes;
  }

  getEffectiveNode(id: NodeId): BaseNode | undefined {
    const real = this.mainScene.getNode(id);
    if (!this.owners.size) return real;
    const cached = this.effectiveReads.get(id);
    if (cached && cached.real === real) return cached.node;
    // A node no owner ghosts, hides or overrides IS the committed node; its
    // read is not cached. Cached, every node of a page read once kept an entry
    // for as long as the overlay stood still: live objects a full GC walks.
    if (!this.nodeTouched(id)) return real;
    const node = this.getEffectiveNodeInternal(id);
    this.effectiveReads.set(id, { real, node });
    return node;
  }

  getEffectiveNodeExcluding(
    id: NodeId,
    owner: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): BaseNode | undefined {
    return this.getEffectiveNodeInternal(id, owner, options?.normalOnly);
  }

  getEffectiveParent(id: NodeId): NodeId | null | undefined {
    const real = this.mainScene.getNode(id);
    if (!this.owners.size) return real?.parentId;
    const cached = this.effectiveParents.get(id);
    if (cached && cached.real === real) return cached.parentId;
    // Without a ghost or a reparent claim the parent is the committed one.
    if (!this.parentTouched(id)) return real?.parentId;
    const parentId = this.getEffectiveParentInternal(id);
    this.effectiveParents.set(id, { real, parentId });
    return parentId;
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

  /** Whether any owner ghosts, hides or overrides `id`. */
  private nodeTouched(id: NodeId): boolean {
    for (const state of this.owners.values())
      if (
        state.overrides.has(id) ||
        state.ghosts.has(id) ||
        state.hidden.has(id)
      )
        return true;
    return false;
  }

  /** Whether any owner ghosts `id` or claims its parent. */
  private parentTouched(id: NodeId): boolean {
    for (const state of this.owners.values())
      if (state.ghosts.has(id) || state.reparents.has(id)) return true;
    return false;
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
    const states = this.statesExcluding(excluded);
    const committed = this.mainScene.getChildEntries(parentId);
    if (states.length === 0) {
      // No overlay owner: the committed children ARE the effective children.
      // Same projection and order as below without its per-owner merge.
      const passthrough: LocalSceneChildEntry[] = [];
      for (const { id, index } of committed) {
        const node = this.mainScene.getNode(id);
        if (node) passthrough.push({ id, index, node });
      }
      return passthrough.sort(byChildIndex);
    }
    const entries = new Map<NodeId, LocalSceneChildEntry>();
    for (const entry of committed) {
      if (
        states.some(
          (state) =>
            state.reparents.has(entry.id) || state.hidden.has(entry.id),
        )
      )
        continue;
      const node = this.effectiveNodeAmong(states, entry.id);
      if (!node) continue;
      let index = entry.index;
      for (const state of states) index = state.reorders.get(entry.id) ?? index;
      entries.set(entry.id, { id: entry.id, index, node });
    }
    for (const state of states) {
      for (const id of state.ghosts.childrenOf(parentId)) {
        const ghost = state.ghosts.get(id)!;
        if (this.effectiveGhost(id, excluded) !== ghost) continue;
        entries.set(ghost.id, {
          id: ghost.id,
          index: state.indices.get(ghost.id) ?? '',
          node: ghost,
        });
      }
    }
    for (const state of states) {
      for (const id of state.reparents.childrenOf(parentId)) {
        if (this.getEffectiveParentInternal(id, excluded) !== parentId)
          continue;
        const node = this.getEffectiveNodeInternal(id, excluded);
        if (!node) continue;
        entries.set(id, { id, index: state.indices.get(id) ?? '', node });
      }
    }
    return [...entries.values()].sort(byChildIndex);
  }

  private getEffectiveNodeInternal(
    id: NodeId,
    excluded?: OverlayOwner,
    normalOnly = false,
  ): BaseNode | undefined {
    return this.effectiveNodeAmong(
      this.statesExcluding(excluded, normalOnly),
      id,
    );
  }

  /** The effective node over an already-materialized owner order: the last
   *  ghost wins, a hide removes a real node, overrides merge in order. */
  private effectiveNodeAmong(
    states: readonly OwnerState[],
    id: NodeId,
  ): BaseNode | undefined {
    let ghost: BaseNode | undefined;
    for (const state of states) ghost = state.ghosts.get(id) ?? ghost;
    if (ghost) return ghost;
    if (hiddenAmong(states, id)) return undefined;
    const real = this.mainScene.getNode(id);
    if (!real) return undefined;
    let components: LocalSceneComponentPatch = real.components;
    let changed = false;
    for (const state of states) {
      const patch = state.overrides.get(id);
      if (!patch) continue;
      components = mergeComponentPatches(components, patch);
      changed = true;
    }
    return changed
      ? { ...real, components: components as BaseNode['components'] }
      : real;
  }

  /**
   * The committed node with only derived-background overrides applied: where
   * the document's geometry settles, without any gesture, preview or remote
   * edit layered on top. The committed node itself when nothing derived it.
   */
  getSettledNode(id: NodeId): BaseNode | undefined {
    const real = this.mainScene.getNode(id);
    if (!real) return undefined;
    let components: LocalSceneComponentPatch = real.components;
    let changed = false;
    for (const [owner, state] of this.owners) {
      if (this.ownerRoles.get(owner) !== 'derived-background') continue;
      const patch = state.overrides.get(id);
      if (!patch) continue;
      components = mergeComponentPatches(components, patch);
      changed = true;
    }
    return changed
      ? { ...real, components: components as BaseNode['components'] }
      : real;
  }

  /** Whether any derived-background owner currently holds an override. */
  hasDerivedBackground(): boolean {
    for (const [owner, state] of this.owners)
      if (
        this.ownerRoles.get(owner) === 'derived-background' &&
        state.overrides.size > 0
      )
        return true;
    return false;
  }

  getNode(id: NodeId): BaseNode | undefined {
    return this.effectiveGhost(id);
  }

  getNodeLive(id: NodeId): BaseNode | undefined {
    return this.getNode(id);
  }

  hasGhost(id: NodeId): boolean {
    return this.effectiveGhost(id) !== undefined;
  }

  /** Entry points for walking ghost subtrees in the merged scene. Roots from
   * different owners may overlap, just as their claims can. */
  *ghostSubtreeRoots(): IterableIterator<NodeId> {
    for (const state of this.statesExcluding()) yield* state.ghosts.roots();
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

  reparentedIds(options?: LocalSceneReadOptions): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding(undefined, options?.normalOnly)) {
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

  overriddenIds(options?: LocalSceneReadOptions): IterableIterator<NodeId> {
    const ids = new Set<NodeId>();
    for (const state of this.statesExcluding(undefined, options?.normalOnly)) {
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

  isEmpty(
    excludedOwner?: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): boolean {
    for (const [owner, state] of this.owners)
      if (
        owner !== excludedOwner &&
        (!options?.normalOnly ||
          this.ownerRoles.get(owner) !== 'derived-background') &&
        !stateIsEmpty(state)
      )
        return false;
    return true;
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
    const affected = [...new Set([...this.owners.values()].flatMap(stateIds))];
    devTrace('local-scene.rebind', () => ({
      localSceneId: this.debugId,
      previousGraph: devTraceObjectId(this.mainScene as object, 'graph'),
      nextGraph: devTraceObjectId(mainScene as object, 'graph'),
      affectedIds: affected,
      sizeBefore: this.size(),
    }));
    this.mainScene = mainScene;
    this.readScope.clear();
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
    const affected = new Set<NodeId>();
    for (const [owner, state] of this.owners) {
      if (state.reparents.delete(realId)) affected.add(realId);
      if (state.overrides.delete(realId)) affected.add(realId);
      if (state.hidden.delete(realId)) affected.add(realId);
      if (state.reorders.delete(realId)) affected.add(realId);
      state.indices.delete(realId);
      for (const id of state.ghosts.childrenOf(realId)) {
        state.ghosts.delete(id);
        state.indices.delete(id);
        affected.add(id);
      }
      if (stateIsEmpty(state)) this.owners.delete(owner);
    }
    if (affected.size > 0) this.emit(null, 'canonical-remove', [...affected]);
  }
}

function componentsOf(patch: LocalSceneComponentPatch): ComponentKey[] {
  return Object.keys(patch) as ComponentKey[];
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
] as const;

function isNativeLocalScene(value: LocalSceneView): value is LocalScene {
  return nativeLocalScenes.has(value);
}
