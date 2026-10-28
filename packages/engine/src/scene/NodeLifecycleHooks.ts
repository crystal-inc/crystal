import type { BaseNode, NodeComponents } from '../nodes/types';

/**
 * Callbacks fired by `SceneGraph` during its observer fan-out. Kept narrow
 * and synchronous — hooks must NOT mutate the graph in response (an assertion
 * in dev catches re-entrant writes). See `SceneGraph.fireHooks` for the exact
 * phase ordering and for the recreated-node special case (remove fires before
 * add so index-maintaining hooks stay consistent).
 */
export interface NodeLifecycleHooks {
  /** Wrap one complete hook phase. Invoke publish synchronously exactly once,
   * and release any publication scope in finally. Indexes must be current
   * before returning: graph subscriptions run immediately afterward. */
  withBatch?(publish: () => void): void;
  /** Once for an existing touched node whose canonical non-component fields
   * require a full shadow update (for example name or type). The final shadow
   * is already current. Added/recreated nodes use onNodeAdded instead. */
  onNodeMetadataChanged?(nodeId: string): void;
  onNodeAdded?(node: BaseNode): void;
  onNodeRemoved?(nodeId: string, node: BaseNode): void;
  /** positionOnly is present only for observed direct X/Y writes. Unknown or
   * mixed changes retain the conservative full-component notification. */
  onComponentChanged?(
    nodeId: string,
    componentKey: keyof NodeComponents,
    facts?: { readonly positionOnly: true },
  ): void;
  onNodeReparented?(
    nodeId: string,
    previousParentId: string | null,
    parentId: string | null,
  ): void;
}
