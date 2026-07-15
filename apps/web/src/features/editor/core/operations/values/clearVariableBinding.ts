import type { ClearBindingInput, OperationResult } from '@repo/workspace/operations';
import { narrowBindingTarget } from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { clearBindingAt as opClearBindingAt } from './apply';

/**
 * Internal logic for clearVariableBinding — pure work, no atomic boundary.
 * Use `clearVariableBinding` (without underscore) from external callers.
 */
async function _clearVariableBinding(input: ClearBindingInput): Promise<OperationResult> {
  try {
    const target = narrowBindingTarget(input.target);
    if (!target) {
      return { ok: false, error: { code: 'clear-binding-failed', message: `Cannot map target { kind: "${input.target.kind}", field: ${JSON.stringify(input.target.field)} } to a valid BindingTarget` } };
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
  return runWorkspaceAction(doc, 'Unbind variable', () => _clearVariableBinding(input));
}
