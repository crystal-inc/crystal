/**
 * Yjs-backed SceneGraph adapter. Public API matches the prior
 * `@repo/engine/scene/SceneGraph` closely so consumers (renderer, hooks)
 * don't see the switch.
 *
 * Backing store: `ydoc.getMap<Y.Map<unknown>>(nodesMapName)` — one Y.Map per
 * node with prefixed keys (§3.4). POJO shadow cache (§4.3) keyed by node id
 * with structural sharing across component slots (§4.3.1).
 *
 * Observer pipeline (§4.5): single `observeDeep` on the nodes map; phase-1
 * rebuild shadows and byParent index; phase-2 fire lifecycle hooks; phase-3
 * fan out to subscribers. `isNotifying` guards against synchronous
 * re-entrant writes from hooks.
 *
 * MVP: covers CRUD for transform/appearance/cornerRadius, parent-link
 * hierarchy, subscribe APIs, lifecycle hooks. Remaining components
 * (fills/strokes/effects/text/image/path/…) land in follow-up commits.
 */

import * as Y from 'yjs';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { NodeLifecycleHooks } from '@repo/engine/workspace';
import { transact } from './transact';
import { rebuildShadow } from './sceneShadow';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  CORNER_RADIUS,
  componentPrefixOf,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  SYS_VERSION,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from './sceneKeys';
import { compareIndices, indexAfter, indexBetween } from './FractionalIndex';

const IS_DEV = typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';

type NodeListener = (node: BaseNode | undefined) => void;
type ChildrenListener = (childIds: readonly string[]) => void;
type StructureListener = (change: { added: string[]; removed: string[] }) => void;
type AllListener = (dirtyIds: ReadonlySet<string>) => void;

export class SceneGraph {
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;

  private readonly shadow = new Map<string, BaseNode>();
  private readonly byParent = new Map<string | null, Set<string>>();
  private readonly removedShadows = new Map<string, BaseNode>();

  private readonly nodeListeners = new Map<string, Set<NodeListener>>();
  private readonly childrenListeners = new Map<string | null, Set<ChildrenListener>>();
  private readonly structureListeners = new Set<StructureListener>();
  private readonly allListeners = new Set<AllListener>();

  private changedNodeIds = new Set<string>();
  private versionCounter = 0;
  private structuralCounter = 0;
  private isNotifying = false;

  private hooks?: NodeLifecycleHooks;

  constructor(ydoc: Y.Doc, yNodes: Y.Map<Y.Map<unknown>>, origin: unknown) {
    this.ydoc = ydoc;
    this.yNodes = yNodes;
    this.origin = origin;
    this.byParent.set(null, new Set());

    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      this.shadow.set(id, node);
      this.indexAdd(id, node.parentId ?? null);
    }

    this.yNodes.observeDeep((events) => this.handleObserver(events));
  }

  // --- Lifecycle hooks ---

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  // --- Reads ---

  getNode(id: string): BaseNode | undefined {
    return this.shadow.get(id);
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    return this.shadow;
  }

  getRootIds(): readonly string[] {
    return this.sortedChildIdsOf(null);
  }

  getChildren(parentId: string): BaseNode[] {
    return this.sortedChildIdsOf(parentId)
      .map((id) => this.shadow.get(id))
      .filter((n): n is BaseNode => !!n);
  }

  getParent(id: string): BaseNode | null {
    const node = this.shadow.get(id);
    if (!node?.parentId) return null;
    return this.shadow.get(node.parentId) ?? null;
  }

  getVersion(): number {
    return this.versionCounter;
  }

  getStructuralVersion(): number {
    return this.structuralCounter;
  }

  flushChangedNodeIds(): ReadonlySet<string> {
    const set = this.changedNodeIds;
    this.changedNodeIds = new Set();
    return set;
  }

  // --- Writes ---

  batchUpdate(fn: () => void): void {
    transact(this.ydoc, this.origin, fn);
  }

  addNode(node: BaseNode, parentId?: string | null, index?: number): void {
    this.assertNotNotifying('addNode');
    transact(this.ydoc, this.origin, () => {
      if (this.yNodes.has(node.id)) return;
      const yNode = this.buildYMapFromNode(node, parentId ?? null, index);
      this.yNodes.set(node.id, yNode);
    });
  }

  removeNode(id: string): void {
    this.assertNotNotifying('removeNode');
    transact(this.ydoc, this.origin, () => {
      const victims = this.collectDescendants(id);
      victims.push(id);
      for (const vid of victims) {
        if (this.yNodes.has(vid)) this.yNodes.delete(vid);
      }
    });
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    this.assertNotNotifying('moveNode');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      yNode.set(SYS_PARENT_ID, newParentId);
      yNode.set(SYS_INDEX, this.computeIndexAt(newParentId, index));
    });
  }

  reorderChildren(parentId: string, newOrder: readonly string[]): void {
    this.assertNotNotifying('reorderChildren');
    transact(this.ydoc, this.origin, () => {
      let prev: string | null = null;
      for (const id of newOrder) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        const next = indexAfter(prev);
        yNode.set(SYS_INDEX, next);
        prev = next;
      }
    });
  }

  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name'>>): void {
    this.assertNotNotifying('updateNode');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      if (partial.name !== undefined) yNode.set(SYS_NAME, partial.name);
    });
  }

  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void {
    this.assertNotNotifying('updateComponent');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      writeComponentPartial(yNode, key, partial);
    });
  }

  removeComponent(id: string, key: keyof NodeComponents): void {
    this.assertNotNotifying('removeComponent');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      clearComponent(yNode, key);
    });
  }

  // --- Subscriptions ---

  subscribeNode(nodeId: string, cb: NodeListener): () => void {
    const set = this.nodeListeners.get(nodeId) ?? new Set();
    set.add(cb);
    this.nodeListeners.set(nodeId, set);
    return () => set.delete(cb);
  }

  subscribeChildren(parentId: string | null, cb: ChildrenListener): () => void {
    const set = this.childrenListeners.get(parentId) ?? new Set();
    set.add(cb);
    this.childrenListeners.set(parentId, set);
    return () => set.delete(cb);
  }

  subscribeStructure(cb: StructureListener): () => void {
    this.structureListeners.add(cb);
    return () => this.structureListeners.delete(cb);
  }

  subscribeAll(cb: AllListener): () => void {
    this.allListeners.add(cb);
    return () => this.allListeners.delete(cb);
  }

  // --- Internals ---

  private sortedChildIdsOf(parentId: string | null): string[] {
    const set = this.byParent.get(parentId);
    if (!set) return [];
    return [...set].sort((a, b) => {
      const ai = this.yNodes.get(a)?.get(SYS_INDEX) as string | undefined;
      const bi = this.yNodes.get(b)?.get(SYS_INDEX) as string | undefined;
      const cmp = compareIndices(ai, bi);
      if (cmp !== 0) return cmp;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  private indexAdd(nodeId: string, parentId: string | null): void {
    let set = this.byParent.get(parentId);
    if (!set) {
      set = new Set();
      this.byParent.set(parentId, set);
    }
    set.add(nodeId);
  }

  private indexRemove(nodeId: string, parentId: string | null): void {
    this.byParent.get(parentId)?.delete(nodeId);
  }

  private indexMove(nodeId: string, from: string | null, to: string | null): void {
    this.indexRemove(nodeId, from);
    this.indexAdd(nodeId, to);
  }

  private collectDescendants(id: string): string[] {
    const out: string[] = [];
    const walk = (nid: string) => {
      const kids = this.byParent.get(nid);
      if (!kids) return;
      for (const kid of kids) {
        out.push(kid);
        walk(kid);
      }
    };
    walk(id);
    return out;
  }

  private computeIndexAt(parentId: string | null, index: number | undefined): string {
    const siblings = this.sortedChildIdsOf(parentId);
    if (siblings.length === 0 || index === undefined || index >= siblings.length) {
      const lastId = siblings[siblings.length - 1];
      const last = lastId ? (this.yNodes.get(lastId)?.get(SYS_INDEX) as string | undefined) : undefined;
      return indexAfter(last ?? null);
    }
    const prevId = siblings[index - 1];
    const nextId = siblings[index];
    const prev = prevId ? (this.yNodes.get(prevId)?.get(SYS_INDEX) as string | undefined) : undefined;
    const next = nextId ? (this.yNodes.get(nextId)?.get(SYS_INDEX) as string | undefined) : undefined;
    return indexBetween(prev ?? null, next ?? null);
  }

  private buildYMapFromNode(
    node: BaseNode,
    parentId: string | null,
    index: number | undefined,
  ): Y.Map<unknown> {
    const yNode = new Y.Map<unknown>();
    yNode.set(SYS_ID, node.id);
    yNode.set(SYS_TYPE, node.type);
    yNode.set(SYS_NAME, node.name);
    yNode.set(SYS_PARENT_ID, parentId);
    yNode.set(SYS_INDEX, this.computeIndexAt(parentId, index));
    yNode.set(SYS_VERSION, 1);
    writeTransform(yNode, node.components.transform);
    writeAppearance(yNode, node.components.appearance);
    if (node.components.cornerRadius) {
      yNode.set(CORNER_RADIUS, node.components.cornerRadius.cornerRadius);
    }
    // Other components wired in follow-up commits as callers land.
    return yNode;
  }

  private assertNotNotifying(method: string): void {
    if (IS_DEV && this.isNotifying) {
      throw new Error(
        `SceneGraph.${method}() called from inside an observer/hook. ` +
          `Hooks must not synchronously mutate the graph. Defer via queueMicrotask().`,
      );
    }
  }

  // --- Observer pipeline (§4.5) ---

  private handleObserver(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const sorted = [...events].sort((a, b) => a.path.length - b.path.length);

    const touched = new Map<string, Set<keyof NodeComponents>>();
    const added: string[] = [];
    const removed: string[] = [];
    const parentChanges = new Set<string>();

    for (const event of sorted) {
      if (event.target === this.yNodes) {
        for (const [key, change] of event.changes.keys) {
          if (change.action === 'add') added.push(key);
          if (change.action === 'delete') removed.push(key);
        }
        continue;
      }
      const nodeId = String(event.path[0]);
      if (removed.includes(nodeId)) continue;

      const prefixes = touched.get(nodeId) ?? new Set<keyof NodeComponents>();
      for (const key of event.changes.keys.keys()) {
        if (key === SYS_PARENT_ID || key === SYS_INDEX) parentChanges.add(nodeId);
        const p = componentPrefixOf(key);
        if (p) prefixes.add(p);
      }
      if (event.path.length >= 2) {
        const p = componentPrefixOf(String(event.path[1]));
        if (p) prefixes.add(p);
      }
      touched.set(nodeId, prefixes);
    }

    this.isNotifying = true;
    try {
      // Phase 1
      for (const id of removed) {
        const prev = this.shadow.get(id);
        if (prev) {
          this.removedShadows.set(id, prev);
          this.indexRemove(id, prev.parentId ?? null);
        }
        this.shadow.delete(id);
        this.changedNodeIds.add(id);
      }
      for (const id of added) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        const node = rebuildShadow(yNode);
        this.shadow.set(id, node);
        this.indexAdd(id, node.parentId ?? null);
        this.changedNodeIds.add(id);
      }
      for (const [id, prefixes] of touched) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        const prev = this.shadow.get(id);
        const next = rebuildShadow(yNode, prev, prefixes);
        this.shadow.set(id, next);
        if (prev && prev.parentId !== next.parentId) {
          this.indexMove(id, prev.parentId ?? null, next.parentId ?? null);
        }
        this.changedNodeIds.add(id);
      }

      this.versionCounter++;
      if (added.length || removed.length || parentChanges.size) {
        this.structuralCounter++;
      }

      // Phase 2 — lifecycle hooks
      if (this.hooks) {
        for (const id of added) {
          const n = this.shadow.get(id);
          if (n) this.hooks.onNodeAdded?.(n);
        }
        for (const [id, prefixes] of touched) {
          for (const p of prefixes) this.hooks.onComponentChanged?.(id, p);
        }
        for (const id of removed) {
          const prev = this.removedShadows.get(id);
          if (prev) this.hooks.onNodeRemoved?.(id, prev);
        }
      }

      // Phase 3 — fan out (snapshot sets to avoid mid-iteration mutation)
      const dirty = this.changedNodeIds;
      for (const id of dirty) {
        const subs = this.nodeListeners.get(id);
        if (subs) {
          const node = this.shadow.get(id);
          for (const cb of [...subs]) cb(node);
        }
      }

      const parentsAffected = new Set<string | null>();
      for (const id of added) {
        const n = this.shadow.get(id);
        parentsAffected.add(n?.parentId ?? null);
      }
      for (const id of removed) {
        const prev = this.removedShadows.get(id);
        parentsAffected.add(prev?.parentId ?? null);
      }
      for (const id of parentChanges) {
        const n = this.shadow.get(id);
        parentsAffected.add(n?.parentId ?? null);
      }
      for (const pid of parentsAffected) {
        const subs = this.childrenListeners.get(pid);
        if (subs) {
          const ids = this.sortedChildIdsOf(pid);
          for (const cb of [...subs]) cb(ids);
        }
      }

      if (added.length || removed.length) {
        const evt = { added: [...added], removed: [...removed] };
        for (const cb of [...this.structureListeners]) cb(evt);
      }

      for (const cb of [...this.allListeners]) cb(dirty);

      this.removedShadows.clear();
    } finally {
      this.isNotifying = false;
    }
  }
}

// ---------------------------------------------------------------------------
// Y-write helpers
// ---------------------------------------------------------------------------

function writeTransform(
  yNode: Y.Map<unknown>,
  t: NodeComponents['transform'],
): void {
  yNode.set(TRANSFORM_X, t.x);
  yNode.set(TRANSFORM_Y, t.y);
  yNode.set(TRANSFORM_WIDTH, t.width);
  yNode.set(TRANSFORM_HEIGHT, t.height);
  yNode.set(TRANSFORM_ROTATION, t.rotation);
}

function writeAppearance(
  yNode: Y.Map<unknown>,
  a: NodeComponents['appearance'],
): void {
  yNode.set(APPEARANCE_OPACITY, a.opacity);
  yNode.set(APPEARANCE_VISIBLE, a.visible);
  yNode.set(APPEARANCE_LOCKED, a.locked);
  yNode.set(APPEARANCE_BLEND_MODE, a.blendMode);
}

function writeComponentPartial<K extends keyof NodeComponents>(
  yNode: Y.Map<unknown>,
  key: K,
  partial: Partial<NonNullable<NodeComponents[K]>>,
): void {
  switch (key) {
    case 'transform':
      writeTransformPartial(yNode, partial as Partial<NodeComponents['transform']>);
      return;
    case 'appearance':
      writeAppearancePartial(yNode, partial as Partial<NodeComponents['appearance']>);
      return;
    case 'cornerRadius': {
      const p = partial as Partial<NonNullable<NodeComponents['cornerRadius']>>;
      if (p.cornerRadius !== undefined) yNode.set(CORNER_RADIUS, p.cornerRadius);
      return;
    }
    default:
      return;
  }
}

function writeTransformPartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['transform']>,
): void {
  if (p.x !== undefined) yNode.set(TRANSFORM_X, p.x);
  if (p.y !== undefined) yNode.set(TRANSFORM_Y, p.y);
  if (p.width !== undefined) yNode.set(TRANSFORM_WIDTH, p.width);
  if (p.height !== undefined) yNode.set(TRANSFORM_HEIGHT, p.height);
  if (p.rotation !== undefined) yNode.set(TRANSFORM_ROTATION, p.rotation);
}

function writeAppearancePartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['appearance']>,
): void {
  if (p.opacity !== undefined) yNode.set(APPEARANCE_OPACITY, p.opacity);
  if (p.visible !== undefined) yNode.set(APPEARANCE_VISIBLE, p.visible);
  if (p.locked !== undefined) yNode.set(APPEARANCE_LOCKED, p.locked);
  if (p.blendMode !== undefined) yNode.set(APPEARANCE_BLEND_MODE, p.blendMode);
}

function clearComponent(yNode: Y.Map<unknown>, key: keyof NodeComponents): void {
  switch (key) {
    case 'cornerRadius':
      yNode.delete(CORNER_RADIUS);
      return;
    default:
      return;
  }
}
