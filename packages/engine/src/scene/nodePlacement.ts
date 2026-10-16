import type { SceneNodeSnapshot, TransformComponent } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

/** The authored geometry needed to place a node, with no paint or text data. */
export interface NodePlacement {
  readonly parentId: string | null;
  readonly transform: Readonly<TransformComponent>;
}

export function placementOfNode(
  node: SceneNodeSnapshot | undefined,
): NodePlacement | undefined {
  return (
    node && { parentId: node.parentId, transform: node.components.transform }
  );
}

/** Views may project placement through their own node reader; simple adapters
 * retain the full read fallback. No derived state survives this call. */
export function readNodePlacement(
  graph: Pick<SceneGraphLike, 'getNode' | 'getNodePlacement'>,
  id: string,
): NodePlacement | undefined {
  const reader = graph.getNodePlacement;
  return reader ? reader.call(graph, id) : placementOfNode(graph.getNode(id));
}
