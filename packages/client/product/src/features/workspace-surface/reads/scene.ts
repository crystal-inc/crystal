import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent, type BaseNode, type NodeId } from '@repo/engine/nodes';
import { getNodeWorldBounds, type Bounds } from '@repo/engine/geometry';
import type { SceneSnapshot } from '@repo/workspace/surface';
import { getMeasuredSize } from '@/features/editor/core/engine/renderedSize';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

export function createSceneReads(doc: WorkspaceDoc) {
  // Read the ACTIVE page (what the user is looking at + where `actions` write via
  // core/operations), NOT a hardcoded first page. Otherwise scene reads
  // (getNode/getDescendants/…) silently target the wrong page whenever the user
  // is on any page but the first — e.g. capture-selection sees the selected id
  // (from the global selection store) but `getNode` on page[0] returns null.
  // Falls back to the first page before the active-page store is populated.
  const getPage = () => {
    const activeId = useActivePageStore.getState().activePageId;
    return (
      (activeId ? doc.getPage(activeId) : undefined) ?? doc.getUserPages()[0]!
    );
  };

  return {
    async snapshot(): Promise<SceneSnapshot> {
      const graph = getPage().sceneGraph;
      const allNodes = graph.getAllNodes();
      const nodes = new Map<NodeId, BaseNode>();
      for (const [id, node] of allNodes) nodes.set(id, node);
      return { nodes, rootIds: [...graph.getRootIds()] };
    },

    async getNode(id: NodeId): Promise<BaseNode | null> {
      return getPage().sceneGraph.getNode(id) ?? null;
    },

    async getSiblings(nodeId: NodeId): Promise<BaseNode[]> {
      const graph = getPage().sceneGraph;
      const node = graph.getNode(nodeId);
      if (!node) return [];
      const siblingIds = graph.getChildIds(node.parentId);
      return siblingIds
        .filter((id) => id !== nodeId)
        .map((id) => graph.getNode(id))
        .filter((n): n is BaseNode => n !== undefined);
    },

    async getDescendants(nodeId: NodeId): Promise<BaseNode[]> {
      return getPage().sceneGraph.getDescendants(nodeId);
    },

    async getAncestors(nodeId: NodeId): Promise<BaseNode[]> {
      return getPage().sceneGraph.getAncestors(nodeId);
    },

    async getRenderedBounds(nodeId: NodeId): Promise<Bounds | null> {
      const graph = getPage().sceneGraph;
      const node = graph.getNode(nodeId);
      if (!node) return null;
      // WORLD-space bounds (the documented surface contract): accumulate ancestor
      // transforms via getNodeWorldBounds, NOT the parent-LOCAL transform.x/y — a
      // node nested under an offset frame would otherwise report wrong coordinates
      // (capture/placement offset). Width/height come from the transform box.
      const world = getNodeWorldBounds(graph, nodeId);
      // Only fixed-box text can hide overflow behind its pinned transform; every
      // other node (and auto-resizing text, whose transform already tracks
      // content) renders at its transform size. So only consult the renderer's
      // measured size for fixed text, and fall back to the world bounds when no
      // renderer is mounted (headless) or it reports none.
      if (
        hasComponent(node, 'text') &&
        node.components.text.autoResize === 'fixed'
      ) {
        const measured = getMeasuredSize(nodeId);
        if (measured) {
          return {
            x: world.x,
            y: world.y,
            width: measured.width,
            height: measured.height,
          };
        }
      }
      return world;
    },
  };
}
