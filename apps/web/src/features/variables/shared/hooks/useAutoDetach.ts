import { useCallback } from 'react';
import { removeVariableBinding } from '@/features/editor/core/operations/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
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
 * The detach + subsequent property edit are wrapped in a single labeled
 * undo entry via `doc.labeledTransact` — the caller only needs to fire
 * the detach and then immediately write the new value.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeBindings(nodeId);
  const doc = useWorkspaceDoc();

  return useCallback(
    (target: BindingTarget) => {
      if (getBindingForTarget(bindings, target)) {
        doc.labeledTransact('Unbind variable', () => {
          removeVariableBinding(nodeId, target);
        });
      }
    },
    [bindings, nodeId, doc],
  );
}
