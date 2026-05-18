import type { ClearBindingInput, OperationResult } from '@repo/workspace/surface';
import type { BindingTarget } from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { clearBindingAt as opClearBindingAt } from './apply';

/**
 * Converts the surface's simplified target shape to the engine's BindingTarget.
 * Collection-keyed targets (fill, stroke, effect) require an itemKey not present
 * in the surface input — those cannot be resolved and return null.
 */
function toBindingTarget(raw: ClearBindingInput['target']): BindingTarget | null {
  const { kind, field } = raw;
  if (kind === 'transform' && field) return { kind: 'transform', field: field as BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never };
  if (kind === 'appearance' && field === 'opacity') return { kind: 'appearance', field: 'opacity' };
  if (kind === 'appearance-visibility') return { kind: 'appearance-visibility' };
  if (kind === 'cornerRadius' && field) return { kind: 'cornerRadius', field: field as BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never };
  if (kind === 'text' && field) return { kind: 'text', field: field as BindingTarget & { kind: 'text' } extends { field: infer F } ? F : never };
  if (kind === 'layout' && field) return { kind: 'layout', field: field as BindingTarget & { kind: 'layout' } extends { field: infer F } ? F : never };
  return null;
}

/**
 * Internal logic for clearVariableBinding — pure work, no atomic boundary.
 * Use `clearVariableBinding` (without underscore) from external callers.
 */
async function _clearVariableBinding(input: ClearBindingInput): Promise<OperationResult> {
  try {
    const target = toBindingTarget(input.target);
    if (!target) {
      return { ok: false, error: { code: 'clear-binding-failed', message: `Cannot map target kind "${input.target.kind}" to a BindingTarget without an item key` } };
    }
    opClearBindingAt(input.nodeId, target);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'clear-binding-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical clearVariableBinding — typed surface input, OperationResult envelope.
 * Drops the binding at the specified target without requiring knowledge of which
 * variable was bound (used by auto-detach-on-edit flows and the AI bridge).
 */
export async function clearVariableBinding(input: ClearBindingInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Unbind variable', () => _clearVariableBinding(input));
}
