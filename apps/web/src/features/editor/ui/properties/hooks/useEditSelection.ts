import { useCallback } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * Returns a multi-id write fan-out helper.
 *
 * Fans `apply` out across every id in `ids` through `doc.atomicLive(label, …)` —
 * the synchronous, undo-tracked, coalescing write path for live per-frame
 * edits. All per-id writes land in ONE Yjs transaction (one shadow rebuild);
 * consecutive edits inside the UndoManager's capture window coalesce into a
 * SINGLE undo entry (so a live color-picker drag — `onChange` on every
 * pointermove — is one undo step, not one-per-frame); and `label` is stamped
 * onto that entry so the undo menu shows the action by name.
 *
 * One id or many, the behavior is identical. Empty ids: no-op.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const doc = useWorkspaceDoc();
  const key = ids.join(',');
  return useCallback(
    (label, apply) => {
      if (ids.length === 0) return;
      doc.atomicLive(label, () => {
        for (const id of ids) apply(id);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, doc],
  );
}
