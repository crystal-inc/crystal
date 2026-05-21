import { useCallback } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * Returns a multi-id write fan-out helper.
 *
 * Single-id: applies the per-id fn directly (no atomic — matches main convention
 * where single-id property writes are bare). Multi-id: wraps in
 * `doc.atomic(label, fn)` so all writes coalesce into one undo entry.
 * Empty ids: no-op.
 *
 * The unawaited Promise is reported via `.catch` so a throwing fn surfaces
 * in the console.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const doc = useWorkspaceDoc();
  const key = ids.join(',');
  return useCallback(
    (label, apply) => {
      if (ids.length === 0) return;
      if (ids.length === 1) {
        apply(ids[0]);
        return;
      }
      doc
        .atomic(label, () => {
          for (const id of ids) apply(id);
        })
        .catch((e: unknown) => console.error(`${label} failed:`, e));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, doc],
  );
}
