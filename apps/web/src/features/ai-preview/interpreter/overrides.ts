import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike, LayoutConfig, VariableBinding } from '@repo/engine';
import type { DraftScene } from '../DraftScene';

const DEFAULT_LAYOUT: Partial<LayoutConfig> = { direction: 'horizontal', spacing: 8 } as never;

export function applyApplyAutoLayout(op: Extract<Operation, { kind: 'applyAutoLayout' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  for (const id of op.input.nodeIds) {
    draft.addOverride({ kind: 'layout-config-override', nodeId: id, patch: (op.input.config ?? {}) as Partial<LayoutConfig> });
  }
}

export function applyRemoveAutoLayout(op: Extract<Operation, { kind: 'removeAutoLayout' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  for (const id of op.input.nodeIds) {
    draft.addOverride({ kind: 'layout-config-override', nodeId: id, patch: null });
  }
}

export function applyToggleAutoLayout(op: Extract<Operation, { kind: 'toggleAutoLayout' }>, draft: DraftScene, scene: SceneGraphLike): void {
  for (const id of op.input.nodeIds) {
    const node = scene.getNode(id);
    const hasLayout = !!node?.components.children?.layout;
    draft.addOverride({
      kind: 'layout-config-override',
      nodeId: id,
      patch: hasLayout ? null : { ...DEFAULT_LAYOUT, ...(op.input.config ?? {}) } as Partial<LayoutConfig>,
    });
  }
}

export function applyApplyVariable(op: Extract<Operation, { kind: 'applyVariable' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  const key = `${op.input.target?.kind ?? 'unknown'}${op.input.target?.field ? '.' + op.input.target.field : ''}`;
  const binding: VariableBinding = { variablePath: op.input.variablePath, expectedType: 'unknown' } as VariableBinding;
  draft.addOverride({ kind: 'variable-binding-override', nodeId: op.input.nodeId, key, binding });
}

export function applyClearVariableBinding(op: Extract<Operation, { kind: 'clearVariableBinding' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  const key = `${op.input.target.kind}${op.input.target.field ? '.' + op.input.target.field : ''}`;
  draft.addOverride({ kind: 'variable-binding-override', nodeId: op.input.nodeId, key, binding: null });
}
