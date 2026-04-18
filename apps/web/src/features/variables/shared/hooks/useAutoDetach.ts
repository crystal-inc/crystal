import { useCallback } from 'react';
import { removeVariableBinding } from '@/features/editor/core/operations/variables';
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
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeBindings(nodeId);

  return useCallback(
    (target: BindingTarget) => {
      if (getBindingForTarget(bindings, target)) {
        removeVariableBinding(nodeId, target);
      }
    },
    [bindings, nodeId],
  );
}
