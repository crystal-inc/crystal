import type { AuthoredProjectionDependency } from './useAuthoredEditProjection';
import { useCanvasSceneStore } from './useCanvasState';
import {
  useSceneNodeFromGraph,
  useSceneNodesFromGraph,
} from './sceneNodeSubscriptions';
export function useSceneNode(
  nodeId: string,
  dependency: AuthoredProjectionDependency = 'all',
) {
  return useSceneNodeFromGraph(
    useCanvasSceneStore((state) => state.graph),
    nodeId,
    dependency,
  );
}
export function useSceneNodes(
  ids: readonly string[],
  dependency: AuthoredProjectionDependency = 'all',
) {
  return useSceneNodesFromGraph(
    useCanvasSceneStore((state) => state.graph),
    ids,
    dependency,
  );
}
