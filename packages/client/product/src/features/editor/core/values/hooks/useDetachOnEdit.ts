import { useCallback } from 'react';
import { clearBindingAt } from '@/features/editor/core/operations/values';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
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
 * undo entry via `runWorkspaceAction` — the caller only needs to fire
 * the detach and then immediately write the new value.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeValueSources(nodeId);
  const doc = useWorkspaceDoc();

  return useCallback(
    (target: BindingTarget) => {
      if (getBindingForTarget(bindings, target)) {
        runWorkspaceAction(doc, 'Unbind variable', () => {
          clearBindingAt(nodeId, target);
        }).catch((e) => console.error('Unbind variable failed:', e));
      }
    },
    [bindings, nodeId, doc],
  );
}
