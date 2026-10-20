/**
 * FROZEN REFERENCE — how `SceneGraph` answered reads inside an open Yjs
 * transaction before it kept its own `SceneTransaction` overlay (S2a): by
 * inspecting `ydoc._transaction`, `_transactionCleanups` and
 * `transaction.changed`. Kept verbatim (modulo the export shape — it reads the
 * graph's private state from outside) so the equivalence test can prove the
 * overlay answers every read exactly as this did. Test support only; this is
 * the one place under `__tests__` allowed to read Yjs transaction internals.
 */
import * as Y from 'yjs';
import type { BaseNode, NodeComponents } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import {
  placementOfNode,
  type NodePlacement,
} from '../../../src/scene/nodePlacement';
import {
  affectsHierarchy,
  projectParentLinks,
} from '../../../src/scene/hierarchyProjection';
import {
  readHierarchyIndex,
  readHierarchyParent,
} from '../../../src/scene/hierarchyPlacement';
import {
  rebuildNodePlacement,
  rebuildShadow,
} from '../../../src/scene/shadow';
import {
  COMPONENT_PROPERTIES,
  EFFECTS,
  FILLS,
  STROKES,
  SYS_ID,
  SYS_TYPE,
  TOKEN_THEME_OVERRIDES,
  VALUE_SOURCES,
  componentPrefixOf,
} from '../../../src/scene/keys';
import { compareIndices } from '../../../src/crdt/FractionalIndex';

const NESTED_COMPONENT_KEYS = [
  FILLS,
  STROKES,
  EFFECTS,
  VALUE_SOURCES,
  TOKEN_THEME_OVERRIDES,
  COMPONENT_PROPERTIES,
] as const;

function changedWithin(
  type: Y.AbstractType<unknown>,
  transaction: Y.Transaction,
): boolean {
  const changes: ReadonlyMap<
    object,
    ReadonlySet<string | null>
  > = transaction.changed;
  if (changes.has(type)) return true;
  if (type instanceof Y.Map || type instanceof Y.Array) {
    for (const value of type instanceof Y.Map ? type.values() : type) {
      if (value instanceof Y.AbstractType && changedWithin(value, transaction))
        return true;
    }
  }
  return false;
}

function rebuildTransactionShadow(
  yNode: Y.Map<unknown>,
  prev: BaseNode | undefined,
  transaction: Y.Transaction,
): BaseNode | null {
  if (!prev) return rebuildShadow(yNode);
  const changes: ReadonlyMap<
    object,
    ReadonlySet<string | null>
  > = transaction.changed;
  const keys = changes.get(yNode);
  if (keys?.has(SYS_ID) || keys?.has(SYS_TYPE)) return rebuildShadow(yNode);
  const touched = new Set<keyof NodeComponents>();
  if (keys) {
    for (const key of keys) {
      if (typeof key !== 'string') continue;
      const component = componentPrefixOf(key);
      if (component) touched.add(component);
    }
  }
  for (const key of NESTED_COMPONENT_KEYS) {
    const component = componentPrefixOf(key)!;
    if (touched.has(component)) continue;
    const value = yNode.get(key);
    if (value instanceof Y.AbstractType && changedWithin(value, transaction))
      touched.add(component);
  }
  return !keys?.size && touched.size === 0
    ? prev
    : rebuildShadow(yNode, prev, touched);
}

interface GraphInternals {
  readonly ydoc: Y.Doc;
  readonly yNodes: Y.Map<Y.Map<unknown>>;
  readonly shadow: ReadonlyMap<string, BaseNode>;
  readonly isNotifying: boolean;
  readonly hasProjectedParentLinks: boolean;
  readonly shadowProjectionComplete: boolean;
}

export interface LegacyTransactionReader {
  /** The old gate: a read inside an open, not-yet-published transaction. */
  requiresLiveTransactionRead(): boolean;
  getNode(id: string): BaseNode | undefined;
  getNodePlacement(id: string): NodePlacement | undefined;
  getNodeLive(id: string): BaseNode | undefined;
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  getChildIds(parentId: string | null): readonly string[];
  getChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[];
}

/** The pre-overlay transaction reads of `graph`, over its live private state. */
export function legacyTransactionReader(
  graph: SceneGraph,
): LegacyTransactionReader {
  const g = graph as unknown as GraphInternals;

  const requiresLiveTransactionRead = () =>
    g.ydoc._transaction != null && !g.isNotifying;

  const readTransactionNode = (
    id: string,
    yNode: Y.Map<unknown>,
  ): BaseNode | null => {
    const transaction = g.ydoc._transaction;
    if (!transaction) return rebuildShadow(yNode);
    const cleanups = g.ydoc._transactionCleanups;
    if (cleanups.length !== 1 || cleanups[0] !== transaction) {
      return rebuildShadow(yNode);
    }
    const changes: ReadonlyMap<
      object,
      ReadonlySet<string | null>
    > = transaction.changed;
    const prev = changes.get(g.yNodes)?.has(id) ? undefined : g.shadow.get(id);
    return rebuildTransactionShadow(
      yNode,
      g.shadowProjectionComplete ? prev : undefined,
      transaction,
    );
  };

  const parentLinkChanged = (
    id: string,
    yNode: Y.Map<unknown>,
    keys: Iterable<string | null> | undefined,
  ): boolean => {
    if (!keys) return false;
    let written = false;
    for (const key of keys) {
      if (key !== null && affectsHierarchy(key)) {
        written = true;
        break;
      }
    }
    if (!written) return false;
    if (g.hasProjectedParentLinks || !g.shadowProjectionComplete) return true;
    const previous = g.shadow.get(id);
    return !previous || readHierarchyParent(yNode) !== previous.parentId;
  };

  const hasPendingHierarchyChanges = (nodeId?: string): boolean => {
    if (!requiresLiveTransactionRead()) return false;
    const transaction = g.ydoc._transaction;
    if (!transaction) return false;
    const cleanups = g.ydoc._transactionCleanups;
    if (cleanups.length !== 1 || cleanups[0] !== transaction) return true;
    const changed: ReadonlyMap<
      object,
      ReadonlySet<string | null>
    > = transaction.changed;
    if (changed.has(g.yNodes)) return true;
    if (nodeId !== undefined) {
      const visited = g.hasProjectedParentLinks ? new Set<string>() : null;
      let current: string | null = nodeId;
      while (current !== null && !visited?.has(current)) {
        visited?.add(current);
        const yNode = g.yNodes.get(current);
        if (!yNode) break;
        if (parentLinkChanged(current, yNode, changed.get(yNode))) return true;
        const parent: unknown = g.hasProjectedParentLinks
          ? readHierarchyParent(yNode)
          : g.shadow.get(current)?.parentId;
        current = typeof parent === 'string' ? parent : null;
      }
      return false;
    }
    for (const [target, keys] of transaction.changed) {
      if (Object.is(target, g.yNodes)) return true;
      if (target.parent !== g.yNodes) continue;
      const yNode = target as unknown as Y.Map<unknown>;
      const id = yNode.get(SYS_ID);
      if (typeof id !== 'string' || parentLinkChanged(id, yNode, keys))
        return true;
    }
    return false;
  };

  const readLiveNodes = (): Map<string, BaseNode> => {
    const nodes = new Map<string, BaseNode>();
    for (const [id, yNode] of g.yNodes) {
      const node = readTransactionNode(id, yNode);
      if (node) nodes.set(id, node);
    }
    const parents = projectParentLinks(nodes, (id) =>
      readHierarchyParent(g.yNodes.get(id)),
    );
    for (const [id, node] of nodes) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId) nodes.set(id, { ...node, parentId });
    }
    return nodes;
  };

  const getLiveChildEntries = (parentId: string | null) => {
    const entries: { id: string; index: string }[] = [];
    const nodes = hasPendingHierarchyChanges() ? readLiveNodes() : g.shadow;
    for (const [id, yNode] of g.yNodes) {
      const node = nodes.get(id);
      if (!node || node.parentId !== parentId) continue;
      entries.push({ id, index: readHierarchyIndex(yNode) ?? '' });
    }
    entries.sort((a, b) => {
      const indexOrder = compareIndices(a.index, b.index);
      if (indexOrder !== 0) return indexOrder;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return entries;
  };

  const getNodeLive = (id: string): BaseNode | undefined => {
    if (hasPendingHierarchyChanges(id)) {
      const chain = new Map<string, { readonly parentId: unknown }>();
      let current: string | null = id;
      while (current !== null && !chain.has(current)) {
        const yNode = g.yNodes.get(current);
        if (
          !yNode ||
          typeof yNode.get(SYS_ID) !== 'string' ||
          typeof yNode.get(SYS_TYPE) !== 'string'
        )
          break;
        const parentId = readHierarchyParent(yNode);
        chain.set(current, { parentId });
        current = typeof parentId === 'string' ? parentId : null;
      }
      const yNode = g.yNodes.get(id);
      const node = yNode ? readTransactionNode(id, yNode) : null;
      if (!node) return undefined;
      return { ...node, parentId: projectParentLinks(chain).get(id) ?? null };
    }
    if (requiresLiveTransactionRead()) return getNode(id);
    const yNode = g.yNodes.get(id);
    const node = yNode ? rebuildShadow(yNode) : null;
    return node
      ? { ...node, parentId: g.shadow.get(id)?.parentId ?? null }
      : undefined;
  };

  const getNode = (id: string): BaseNode | undefined => {
    if (requiresLiveTransactionRead()) {
      if (hasPendingHierarchyChanges(id)) return getNodeLive(id);
      const yNode = g.yNodes.get(id);
      const node = yNode ? readTransactionNode(id, yNode) : null;
      if (!node) return undefined;
      const parentId = g.shadow.get(id)?.parentId ?? null;
      return node.parentId === parentId ? node : { ...node, parentId };
    }
    return g.shadow.get(id);
  };

  return {
    requiresLiveTransactionRead,
    getNode,
    getNodeLive,
    getNodePlacement(id) {
      if (requiresLiveTransactionRead()) {
        if (hasPendingHierarchyChanges(id))
          return placementOfNode(getNodeLive(id));
        const yNode = g.yNodes.get(id);
        const placement = yNode ? rebuildNodePlacement(yNode) : undefined;
        return placement
          ? { ...placement, parentId: g.shadow.get(id)?.parentId ?? null }
          : undefined;
      }
      return placementOfNode(g.shadow.get(id));
    },
    getAllNodes() {
      if (requiresLiveTransactionRead()) {
        if (hasPendingHierarchyChanges()) return readLiveNodes();
        const nodes = new Map<string, BaseNode>();
        for (const [id, yNode] of g.yNodes) {
          const node = readTransactionNode(id, yNode);
          if (node) {
            const parentId = g.shadow.get(id)?.parentId ?? null;
            nodes.set(
              id,
              node.parentId === parentId ? node : { ...node, parentId },
            );
          }
        }
        return nodes;
      }
      return graph.getAllNodes();
    },
    getChildIds(parentId) {
      return requiresLiveTransactionRead()
        ? getLiveChildEntries(parentId).map(({ id }) => id)
        : graph.getChildIds(parentId);
    },
    getChildEntries(parentId) {
      return requiresLiveTransactionRead()
        ? getLiveChildEntries(parentId)
        : graph.getChildEntries(parentId);
    },
  };
}
