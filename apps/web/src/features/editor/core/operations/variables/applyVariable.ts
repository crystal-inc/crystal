import type { ApplyVariableInput, OperationResult } from '@repo/workspace/surface';
import type { BindingTarget } from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyVariable as opApplyVariable } from './apply';

/**
 * Converts the surface's simplified target shape to the engine's BindingTarget.
 * Collection-keyed targets (fill, stroke, effect) require an itemKey not present
 * in the surface input — those fall through to undefined so applyVariable uses
 * its default fan-out.
 */
function toBindingTarget(raw: ApplyVariableInput['target']): BindingTarget | undefined {
  if (!raw) return undefined;
  const { kind, field } = raw;
  if (kind === 'transform' && field) return { kind: 'transform', field: field as BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never };
  if (kind === 'appearance' && field === 'opacity') return { kind: 'appearance', field: 'opacity' };
  if (kind === 'appearance-visibility') return { kind: 'appearance-visibility' };
  if (kind === 'cornerRadius' && field) return { kind: 'cornerRadius', field: field as BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never };
  if (kind === 'text' && field) return { kind: 'text', field: field as BindingTarget & { kind: 'text' } extends { field: infer F } ? F : never };
  if (kind === 'layout' && field) return { kind: 'layout', field: field as BindingTarget & { kind: 'layout' } extends { field: infer F } ? F : never };
  return undefined;
}

/**
 * Internal logic for applyVariable — pure work, no atomic boundary.
 * Use `applyVariable` (without underscore) from external callers.
 */
async function _applyVariable(input: ApplyVariableInput): Promise<OperationResult> {
  try {
    const doc = getCurrentDoc()!;
    const variableStore = doc.variableStore;
    const variable = variableStore.getVariable(input.variableSetId, input.variablePath);
    if (!variable) {
      return { ok: false, error: { code: 'apply-variable-failed', message: `Variable not found: ${input.variableSetId}/${input.variablePath}` } };
    }

    const target = toBindingTarget(input.target);
    const applied = opApplyVariable(
      input.nodeId,
      { name: input.variablePath, type: variable.type },
      { variableStore },
      target ? { target } : undefined,
    );

    if (!applied) return { ok: false, error: { code: 'apply-variable-failed', message: 'No compatible binding target on this node' } };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'apply-variable-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical applyVariable — typed surface input, OperationResult envelope.
 * Looks up the variable from the active WorkspaceDoc, then delegates to the
 * internal apply primitive which handles atomic fan-out and composite bindings.
 */
export async function applyVariable(input: ApplyVariableInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'apply-variable-failed', message: 'No active workspace document' } };
  }
  return doc.atomic('Bind variable', () => _applyVariable(input));
}
