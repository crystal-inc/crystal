import { useCanvasSceneStore } from './useCanvasState';
import {
  useSceneNodeFromGraph,
  useSceneNodesFromGraph,
} from './sceneNodeSubscriptions';
export function useSceneNode(nodeId: string) {
  return useSceneNodeFromGraph(
    useCanvasSceneStore((state) => state.graph),
    nodeId,
  );
}
export function useSceneNodes(ids: readonly string[]) {
  return useSceneNodesFromGraph(
    useCanvasSceneStore((state) => state.graph),
    ids,
  );
}
