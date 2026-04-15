import type { SceneSnapshot } from './SceneGraph';
import type { BaseNode } from '../nodes/types';

export interface SerializedSceneSnapshot {
  formatVersion: 1;
  nodes: Record<string, BaseNode>;
  rootIds: string[];
  /** @deprecated Legacy field — kept for backwards-compatible deserialization. */
  pages?: { id: string; name: string }[];
  /** @deprecated Legacy field — kept for backwards-compatible deserialization. */
  pageChildren?: Record<string, string[]>;
  /** @deprecated Legacy field — kept for backwards-compatible deserialization. */
  activePageId?: string;
}

export function serializeSnapshot(snapshot: SceneSnapshot): SerializedSceneSnapshot {
  const nodes: Record<string, BaseNode> = {};
  for (const [id, node] of snapshot.nodes) {
    nodes[id] = node;
  }

  return {
    formatVersion: 1,
    nodes,
    rootIds: [...snapshot.rootIds],
  };
}

export function deserializeSnapshot(data: SerializedSceneSnapshot): SceneSnapshot {
  const nodes = new Map<string, BaseNode>(Object.entries(data.nodes));

  // New format: rootIds is the primary field
  if (data.rootIds && data.rootIds.length > 0) {
    return {
      nodes,
      rootIds: [...data.rootIds],
    };
  }

  // Legacy multi-page format: extract active page rootIds
  if (data.pages && data.pageChildren && data.activePageId) {
    const activeRootIds = data.pageChildren[data.activePageId] ?? [];
    return {
      nodes,
      rootIds: [...activeRootIds],
    };
  }

  // Fallback: derive rootIds from nodes with null parentId
  const rootIds: string[] = [];
  for (const [id, node] of nodes) {
    if (!node.parentId) rootIds.push(id);
  }
  return { nodes, rootIds };
}

/**
 * Extract a single page's data from a legacy multi-page serialized snapshot.
 * Returns a per-page SceneSnapshot containing only the nodes belonging to that page.
 */
export function deserializePageFromLegacy(
  data: SerializedSceneSnapshot,
  pageId: string,
): SceneSnapshot | undefined {
  if (!data.pageChildren) return undefined;
  const pageRootIds = data.pageChildren[pageId];
  if (!pageRootIds) return undefined;

  const allNodes = new Map<string, BaseNode>(Object.entries(data.nodes));
  const pageNodes = new Map<string, BaseNode>();

  const collectDescendants = (nodeId: string) => {
    const node = allNodes.get(nodeId);
    if (!node) return;
    pageNodes.set(nodeId, node);
    if (node.components.children) {
      for (const childId of node.components.children.childrenIds) {
        collectDescendants(childId);
      }
    }
  };

  for (const rootId of pageRootIds) {
    collectDescendants(rootId);
  }

  return {
    nodes: pageNodes,
    rootIds: [...pageRootIds],
  };
}
