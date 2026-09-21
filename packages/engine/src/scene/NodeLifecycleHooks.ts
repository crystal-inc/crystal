import type { BaseNode, NodeComponents } from '../nodes/types';

/**
 * Callbacks fired by `SceneGraph` during its observer fan-out. Kept narrow
 * and synchronous — hooks must NOT mutate the graph in response (an assertion
 * in dev catches re-entrant writes). See `SceneGraph.fireHooks` for the exact
 * phase ordering and for the recreated-node special case (remove fires before
 * add so index-maintaining hooks stay consistent).
 */
export interface NodeLifecycleHooks {
  onNodeAdded?(node: BaseNode): void;
  onNodeRemoved?(nodeId: string, node: BaseNode): void;
  onNodesRemoved?(nodes: readonly BaseNode[]): void;
  onComponentChanged?(nodeId: string, componentKey: keyof NodeComponents): void;
  onNodeReparented?(
    nodeId: string,
    previousParentId: string | null,
    parentId: string | null,
  ): void;
}
