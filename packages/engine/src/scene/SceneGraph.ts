import type { BaseNode, NodeComponents, OptionalComponentKey } from '../nodes/types';
import type { CollectionKey, CollectionItem } from './SceneGraphLike';
import { hasComponent, canAcceptChild } from '../nodes/guards';
import { roundTransform } from '../nodes/roundTransform';
import { cloneNode } from '../nodes/clone';
import { migrateFill, migrateStroke, migrateEffect } from '@repo/paint';

/**
 * Lifecycle hooks invoked by the in-memory SceneGraph. Kept local to the
 * engine scene module now that `@repo/engine/workspace` is gone; the
 * Y-backed `@repo/workspace` ships its own identical interface. Both hook
 * shapes are intentionally kept in sync so callers that work against either
 * graph can share hook implementations.
 */
export interface NodeLifecycleHooks {
  onNodeAdded?(node: BaseNode): void;
  onNodeRemoved?(id: string, node: BaseNode): void;
  onComponentChanged?<K extends keyof NodeComponents>(id: string, key: K): void;
}

export interface SceneSnapshot {
  nodes: Map<string, BaseNode>;
  rootIds: string[];
}

export class SceneGraph {
  private nodes = new Map<string, BaseNode>();
  private version = 0;
  private structuralVersion = 0;
  private nodeVersions = new Map<string, number>();
  private rootIds: string[] = [];
  private changedNodeIds = new Set<string>();
  private hooks?: NodeLifecycleHooks;
  private _batchDepth = 0;
  private _batchDirty = false;
  private _batchStructuralDirty = false;

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  batchUpdate(fn: () => void): void {
    this._batchDepth++;
    try {
      fn();
    } finally {
      this._batchDepth--;
      if (this._batchDepth === 0) {
        if (this._batchStructuralDirty) this.structuralVersion++;
        if (this._batchDirty) this.version++;
        this._batchDirty = false;
        this._batchStructuralDirty = false;
      }
    }
  }

  private bumpVersion(): void {
    if (this._batchDepth > 0) this._batchDirty = true;
    else this.version++;
  }

  private bumpNodeVersion(nodeId: string): void {
    this.nodeVersions.set(nodeId, (this.nodeVersions.get(nodeId) ?? 0) + 1);
  }

  private bumpStructural(): void {
    if (this._batchDepth > 0) {
      this._batchStructuralDirty = true;
      this._batchDirty = true;
    } else {
      this.structuralVersion++;
      this.version++;
    }
  }

  // --- CRUD ---

  addNode(node: BaseNode, parentId?: string | null, index?: number): void {
    parentId = this.resolveValidParent(parentId, node);

    const newNode = {
      ...node,
      parentId: parentId ?? null,
      components: {
        ...node.components,
        transform: roundTransform(node.components.transform),
      },
    };
    this.nodes.set(node.id, newNode);
    this.hooks?.onNodeAdded?.(newNode);

    if (parentId) {
      const parent = this.nodes.get(parentId);
      if (parent && hasComponent(parent, 'children')) {
        const childrenIds = [...parent.components.children.childrenIds];
        if (index !== undefined) {
          childrenIds.splice(index, 0, node.id);
        } else {
          childrenIds.push(node.id);
        }
        this.nodes.set(parentId, {
          ...parent,
          components: {
            ...parent.components,
            children: { ...parent.components.children, childrenIds },
          },
        });
      } else {
        // Parent missing or can't accept children — fall back to root
        newNode.parentId = null;
        if (index !== undefined) {
          this.rootIds = [
            ...this.rootIds.slice(0, index), node.id, ...this.rootIds.slice(index),
          ];
        } else {
          this.rootIds = [...this.rootIds, node.id];
        }
      }
    } else {
      if (index !== undefined) {
        this.rootIds = [
          ...this.rootIds.slice(0, index), node.id, ...this.rootIds.slice(index),
        ];
      } else {
        this.rootIds = [...this.rootIds, node.id];
      }
    }
    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }

  removeNode(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Collect descendants
    const toRemove: string[] = [id];
    const walk = (nodeId: string) => {
      const n = this.nodes.get(nodeId);
      if (!n || !hasComponent(n, 'children')) return;
      for (const childId of n.components.children.childrenIds) {
        toRemove.push(childId);
        walk(childId);
      }
    };
    walk(id);

    // Remove from parent
    if (node.parentId) {
      const parent = this.nodes.get(node.parentId);
      if (parent && hasComponent(parent, 'children')) {
        this.nodes.set(node.parentId, {
          ...parent,
          components: {
            ...parent.components,
            children: {
              ...parent.components.children,
              childrenIds: parent.components.children.childrenIds.filter(
                (cid) => cid !== id,
              ),
            },
          },
        });
      }
    }

    for (const removeId of toRemove) {
      const removed = this.nodes.get(removeId);
      this.nodes.delete(removeId);
      if (removed) this.hooks?.onNodeRemoved?.(removeId, removed);
    }

    const idx = this.rootIds.indexOf(id);
    if (idx !== -1) {
      this.rootIds = this.rootIds.filter((rid) => rid !== id);
    }

    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Remove from old parent
    if (node.parentId) {
      const oldParent = this.nodes.get(node.parentId);
      if (oldParent && hasComponent(oldParent, 'children')) {
        this.nodes.set(node.parentId, {
          ...oldParent,
          components: {
            ...oldParent.components,
            children: {
              ...oldParent.components.children,
              childrenIds: oldParent.components.children.childrenIds.filter(
                (cid) => cid !== id,
              ),
            },
          },
        });
      }
    } else {
      const idx = this.rootIds.indexOf(id);
      if (idx !== -1) {
        this.rootIds = this.rootIds.filter((rid) => rid !== id);
      }
    }

    let resolvedParentId = this.resolveValidParent(newParentId, node);

    if (resolvedParentId) {
      const newParent = this.nodes.get(resolvedParentId);
      if (newParent && hasComponent(newParent, 'children')) {
        const childrenIds = [...newParent.components.children.childrenIds];
        if (index !== undefined) {
          childrenIds.splice(index, 0, id);
        } else {
          childrenIds.push(id);
        }
        this.nodes.set(resolvedParentId, {
          ...newParent,
          components: {
            ...newParent.components,
            children: { ...newParent.components.children, childrenIds },
          },
        });
      } else {
        // Target parent missing or can't accept children — fall back to root
        resolvedParentId = null;
        if (index !== undefined) {
          this.rootIds = [
            ...this.rootIds.slice(0, index), id, ...this.rootIds.slice(index),
          ];
        } else {
          this.rootIds = [...this.rootIds, id];
        }
      }
    } else {
      if (index !== undefined) {
        this.rootIds = [
          ...this.rootIds.slice(0, index), id, ...this.rootIds.slice(index),
        ];
      } else {
        this.rootIds = [...this.rootIds, id];
      }
    }

    this.nodes.set(id, { ...node, parentId: resolvedParentId });
    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }

  reorderChildren(parentId: string, newOrder: readonly string[]): void {
    const parent = this.nodes.get(parentId);
    if (!parent || !hasComponent(parent, 'children')) return;
    this.nodes.set(parentId, {
      ...parent,
      components: {
        ...parent.components,
        children: { ...parent.components.children, childrenIds: [...newOrder] },
      },
    });
    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }

  reorderRootIds(newOrder: string[]): void {
    this.rootIds = [...newOrder];
    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }

  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name'>>): void {
    const node = this.nodes.get(id);
    if (!node) return;
    Object.assign(node, partial);
    this.changedNodeIds.add(id);
    this.bumpNodeVersion(id);
    this.bumpVersion();
  }

  updateComponent<K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const value = key === 'transform' ? roundTransform(partial) : partial;
    const existing = node.components[key];
    if (existing) {
      Object.assign(existing, value);
    } else {
      (node.components as any)[key] = { ...value };
    }
    this.hooks?.onComponentChanged?.(nodeId, key);
    this.changedNodeIds.add(nodeId);
    this.bumpNodeVersion(nodeId);
    this.bumpVersion();
  }

  removeComponent<K extends OptionalComponentKey>(nodeId: string, key: K): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const { [key]: _removed, ...rest } = node.components;
    this.nodes.set(nodeId, {
      ...node,
      components: rest as NodeComponents,
    });
    this.hooks?.onComponentChanged?.(nodeId, key);
    this.changedNodeIds.add('__all__');
    this.bumpNodeVersion(nodeId);
    this.bumpVersion();
  }

  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void {
    const items = this.readCollection(nodeId, collection);
    if (!items || index < 0 || index >= items.length) return;
    const next = items.map((item, i) => (i === index ? { ...item, ...partial } : item));
    this.writeCollection(nodeId, collection, next);
  }

  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void {
    const items = this.readCollection(nodeId, collection) ?? [];
    const insertAt = index === undefined ? items.length : Math.max(0, Math.min(index, items.length));
    const next = [...items.slice(0, insertAt), item, ...items.slice(insertAt)];
    this.writeCollection(nodeId, collection, next);
  }

  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void {
    const items = this.readCollection(nodeId, collection);
    if (!items || index < 0 || index >= items.length) return;
    const next = items.filter((_, i) => i !== index);
    this.writeCollection(nodeId, collection, next);
  }

  private readCollection<K extends CollectionKey>(
    nodeId: string,
    collection: K,
  ): ReadonlyArray<CollectionItem<K>> | undefined {
    const node = this.nodes.get(nodeId);
    if (!node) return undefined;
    if (collection === 'fills') return node.components.fills?.fills as ReadonlyArray<CollectionItem<K>> | undefined;
    if (collection === 'strokes') return node.components.strokes?.strokes as ReadonlyArray<CollectionItem<K>> | undefined;
    return node.components.effects?.effects as ReadonlyArray<CollectionItem<K>> | undefined;
  }

  private writeCollection<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: ReadonlyArray<CollectionItem<K>>,
  ): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const components = node.components as NodeComponents;
    if (collection === 'fills') {
      (components.fills as { fills: ReadonlyArray<CollectionItem<K>> } | undefined) = { fills: items };
    } else if (collection === 'strokes') {
      (components.strokes as { strokes: ReadonlyArray<CollectionItem<K>> } | undefined) = { strokes: items };
    } else {
      (components.effects as { effects: ReadonlyArray<CollectionItem<K>> } | undefined) = { effects: items };
    }
    this.hooks?.onComponentChanged?.(nodeId, collection);
    this.changedNodeIds.add(nodeId);
    this.bumpNodeVersion(nodeId);
    this.bumpVersion();
  }

  // --- Reads ---

  getNode(id: string): BaseNode | undefined {
    return this.nodes.get(id);
  }

  getParent(id: string): BaseNode | null {
    const node = this.nodes.get(id);
    if (!node || !node.parentId) return null;
    return this.nodes.get(node.parentId) ?? null;
  }

  getRootIds(): readonly string[] {
    return this.rootIds;
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    return this.nodes;
  }

  getVersion(): number {
    return this.version;
  }

  getStructuralVersion(): number {
    return this.structuralVersion;
  }

  getNodeVersion(id: string): number {
    return this.nodeVersions.get(id) ?? 0;
  }

  /** Returns the ids changed during the most recent observer batch.
   *  Auto-cleared at the end of fan-out; calling outside a batch returns empty. */
  getRecentChangedNodeIds(): ReadonlySet<string> {
    const result = this.changedNodeIds;
    this.changedNodeIds = new Set();
    return result;
  }

  /** Walk up from parentId until a parent that accepts the child is found. Returns null for root. */
  resolveValidParent(parentId: string | null | undefined, child: BaseNode): string | null {
    let id = parentId ?? null;
    while (id) {
      const parent = this.nodes.get(id);
      if (!parent) return null;
      const currentId = id;
      if (canAcceptChild(
        parent,
        child,
        () => this.getAncestors(currentId),
        (nid) => this.getDescendants(nid),
      )) return id;
      id = parent.parentId;
    }
    return null;
  }

  getChildren(id: string): BaseNode[] {
    const node = this.nodes.get(id);
    if (!node || !hasComponent(node, 'children')) return [];
    return node.components.children.childrenIds
      .map((childId) => this.nodes.get(childId))
      .filter((n): n is BaseNode => n !== undefined);
  }

  getAncestors(id: string): BaseNode[] {
    const ancestors: BaseNode[] = [];
    let current = this.nodes.get(id);
    while (current?.parentId) {
      const parent = this.nodes.get(current.parentId);
      if (!parent) break;
      ancestors.push(parent);
      current = parent;
    }
    return ancestors;
  }

  getDescendants(id: string): BaseNode[] {
    const descendants: BaseNode[] = [];
    const walk = (nodeId: string) => {
      const node = this.nodes.get(nodeId);
      if (!node || !hasComponent(node, 'children')) return;
      for (const childId of node.components.children.childrenIds) {
        const child = this.nodes.get(childId);
        if (child) {
          descendants.push(child);
          walk(childId);
        }
      }
    };
    walk(id);
    return descendants;
  }

  // --- Snapshot ---

  snapshot(): SceneSnapshot {
    const clonedNodes = new Map<string, BaseNode>();
    for (const [id, node] of this.nodes) {
      clonedNodes.set(id, cloneNode(node));
    }
    return {
      nodes: clonedNodes,
      rootIds: [...this.rootIds],
    };
  }

  restore(snapshot: SceneSnapshot, options?: { skipMigration?: boolean }): void {
    const clonedNodes = new Map<string, BaseNode>();
    for (const [id, node] of snapshot.nodes) {
      clonedNodes.set(id, cloneNode(node));
    }
    this.nodes = clonedNodes;

    if (!options?.skipMigration) {
      for (const [, node] of this.nodes) {
        if (node.components.fills) {
          node.components.fills.fills = node.components.fills.fills.map(
            (f) => migrateFill(f)
          );
        }
        if (node.components.strokes) {
          node.components.strokes.strokes = node.components.strokes.strokes.map(
            (s) => migrateStroke(s)
          );
        }
        if (node.components.effects) {
          node.components.effects.effects = node.components.effects.effects.map(
            (e) => migrateEffect(e)
          );
        }
      }
    }

    this.rootIds = [...(snapshot.rootIds ?? [])];
    this.nodeVersions.clear();
    this.changedNodeIds.add('__all__');
    this.bumpStructural();
  }
}
