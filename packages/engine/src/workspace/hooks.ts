import type { BaseNode } from '../nodes/types';

export interface NodeLifecycleHooks {
  onNodeAdded?(node: BaseNode): void;
  onNodeRemoved?(nodeId: string, node: BaseNode): void;
  onComponentChanged?(nodeId: string, componentKey: string): void;
}
