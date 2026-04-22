import { useCallback } from 'react';
import { removeVariableBinding } from '@/features/editor/core/operations/variables';
import { getHistoryManager } from '@/shared/history/useHistory';
import { useNodeBindings, getBindingForTarget } from './useNodeBindings';
import type { BindingTarget } from '@repo/engine/variables';

/**
 * Hook that returns a detach function for auto-detaching variable bindings
 * when user manually edits a property value.
 *
 * Usage in property sections:
 * ```
 * const detach = useDetachOnEdit(nodeId);
 * // In onChange handler:
 * detach(target);
 * setValue(newValue);
 * ```
 *
 * Captures history BEFORE the detach — the subsequent property edit
 * itself isn't captured (canvas history isn't wired yet), but at minimum
 * undo will restore the binding that the user implicitly broke.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeBindings(nodeId);

  return useCallback(
    (target: BindingTarget) => {
      if (getBindingForTarget(bindings, target)) {
        getHistoryManager().capture('Unbind variable');
        removeVariableBinding(nodeId, target);
      }
    },
    [bindings, nodeId],
  );
}
