import type { WorkspaceDoc } from '@repo/workspace';
import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { SceneSnapshot } from '@repo/workspace/surface';

export function createSceneReads(doc: WorkspaceDoc) {
  const getPage = () => doc.getPages()[0]!;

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
  };
}
