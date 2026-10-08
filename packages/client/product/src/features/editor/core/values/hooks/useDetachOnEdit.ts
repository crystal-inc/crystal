import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { clearBindingAt } from '@/features/editor/core/operations/values';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import type { BindingTarget } from '@repo/engine/tokens';

/**
 * Hook that returns a detach function for auto-detaching token bindings
 * when user manually edits a property value, for writes that cannot carry a
 * `clear-binding` intent in their own edit batch (a text range or cursor).
 *
 * ```
 * const detach = useDetachOnEdit(nodeId);
 * const unbinding = detach(target);
 * if (unbinding) void unbinding.then((ok) => ok && setValue(newValue));
 * else setValue(newValue);
 * ```
 *
 * The detach runs as its own `Unbind token` workspace action. A workspace
 * action cannot start while another is running, so the write must wait for
 * the returned promise, and must not run when it resolves `false` (the unbind
 * failed and was reported). `null` means there was nothing to detach.
 * Prefer one edit batch with a `clear-binding` intent whenever the write can
 * take one: that is a single undo entry.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeValueSources(nodeId);
  const doc = useWorkspaceDoc();

  return useCallback(
    (target: BindingTarget): Promise<boolean> | null => {
      if (!getBindingForTarget(bindings, target)) return null;
      return runWorkspaceAction(doc, 'Unbind token', () => {
        clearBindingAt(nodeId, target);
      }).then(
        () => true,
        (e: unknown) => {
          notify(e instanceof Error ? e.message : 'Token unbinding failed', {
            severity: 'error',
          });
          return false;
        },
      );
    },
    [bindings, nodeId, doc],
  );
}
