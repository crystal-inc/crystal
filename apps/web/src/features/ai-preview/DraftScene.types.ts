import type { BaseNode, NodeId } from '@repo/engine';
import type { LayoutConfig, VariableBinding, TransformComponent } from '@repo/engine';

export interface DraftNode {
  readonly kind: 'draft-node';
  readonly node: BaseNode;       // built via engine.createNode / cloneNode / deepCloneSubtree
  readonly parentIsReal: boolean;
}

export type OverrideEntry =
  | { kind: 'layout-config-override'; nodeId: NodeId; patch: Partial<LayoutConfig> | null }
  | { kind: 'variable-binding-override'; nodeId: NodeId; key: string; binding: VariableBinding | null }
  | { kind: 'transform-override'; nodeId: NodeId; patch: Partial<TransformComponent> };

export interface DraftEvent {
  readonly added: readonly NodeId[];
  readonly removed: readonly NodeId[];
  readonly changed: readonly NodeId[];
}
