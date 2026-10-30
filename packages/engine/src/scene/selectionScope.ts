import {
  getParentingConfig,
  getSelectionScopeParentId,
} from '../nodes/typeConfig';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

/** Root workspaces expose direct children by default; organizational wrappers add no level. */
export function isRootSelectionContainer(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  const parenting = getParentingConfig(node);
  return (
    parenting.acceptsChildren &&
    !parenting.selectsAsUnit &&
    !hasComponent(node, 'componentVariant') &&
    !hasComponent(node, 'instance') &&
    getSelectionScopeParentId(graph, node) === null
  );
}
