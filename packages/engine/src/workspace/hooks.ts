import type { BaseNode, NodeComponents } from '../nodes/types';

export interface NodeLifecycleHooks {
  onNodeAdded?(node: BaseNode): void;
  onNodeRemoved?(nodeId: string, node: BaseNode): void;
  onComponentChanged?(nodeId: string, componentKey: keyof NodeComponents): void;
}
