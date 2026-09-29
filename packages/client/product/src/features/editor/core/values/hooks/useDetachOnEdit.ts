import { useCallback } from 'react';
import { clearBindingAt } from '@/features/editor/core/operations/values';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import type { BindingTarget } from '@repo/engine/tokens';

/**
 * Hook that returns a detach function for auto-detaching token bindings
 * when user manually edits a property value.
 *
 * Usage in property sections:
 * ```
 * const detach = useDetachOnEdit(nodeId);
 * // In onChange handler:
 * const unbinding = detach(target);
 * if (unbinding) void unbinding.then(() => setValue(newValue));
 * else setValue(newValue);
 * ```
 *
 * The detach runs as its own `Unbind token` workspace action. A workspace
 * action cannot start while another is running, so a write that follows a
 * detach must wait for the returned promise; `null` means there was nothing
 * to detach and the write may run at once.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeValueSources(nodeId);
  const doc = useWorkspaceDoc();

  return useCallback(
    (target: BindingTarget): Promise<void> | null => {
      if (!getBindingForTarget(bindings, target)) return null;
      return runWorkspaceAction(doc, 'Unbind token', () => {
        clearBindingAt(nodeId, target);
      }).catch((e) => console.error('Unbind token failed:', e));
    },
    [bindings, nodeId, doc],
  );
}
