import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { clearBindingAt } from '@/features/editor/core/operations/values';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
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
 * The detach captures this field's document/Page/graph/history owner and waits
 * at the top-level UI admission port before its own `Unbind token` action.
 * The later write must wait for the returned promise, and must not run when it
 * resolves `false` (the unbind failed and was reported). `null` means nothing to detach.
 * Prefer one edit batch with a `clear-binding` intent whenever the write can
 * take one: that is a single undo entry.
 */
export function useDetachOnEdit(nodeId: string) {
  const bindings = useNodeValueSources(nodeId);
  const submit = useWorkspaceCommand();

  return useCallback(
    (target: BindingTarget): Promise<boolean> | null => {
      if (!getBindingForTarget(bindings, target)) return null;
      return submit((context) => {
        if (!context)
          return Promise.reject(
            new Error('No active scene for token unbinding'),
          );
        return runWorkspaceAction(
          context.doc,
          'Unbind token',
          () => clearBindingAt(nodeId, target, context.graph),
          context.captureSelection,
        );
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
    [bindings, nodeId, submit],
  );
}
