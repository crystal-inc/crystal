import { useCallback } from 'react';
import { requireGraph } from '@/features/editor/core/stores/scene';

/**
 * Returns a multi-id write fan-out helper.
 *
 * Fans `apply` out across every id in `ids` through the active SceneGraph's
 * synchronous `batchUpdate` — the SAME undo-tracked primitive the single-id
 * property path already writes through. All per-id writes land in ONE Yjs
 * transaction (one shadow rebuild), and because `batchUpdate` never calls
 * `stopCapturing`, consecutive edits inside the UndoManager's capture window
 * coalesce into a SINGLE undo entry.
 *
 * That makes a live drag responsive on every id at once: the color picker
 * fires `onChange` on every pointermove, and each frame writes synchronously
 * to all ids (no async `doc.atomic`, no per-frame ActionQueue lag) while the
 * whole gesture collapses to one undo step (no per-frame `stopCapturing`
 * boundary). One id or many, the behavior is identical to the single-id path.
 *
 * `label` is kept for call-site intent but is NOT attached to the undo entry —
 * matching the single-id path, the coalesced fan-out is unlabeled. Empty ids:
 * no-op.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const key = ids.join(',');
  return useCallback(
    (_label, apply) => {
      if (ids.length === 0) return;
      requireGraph().batchUpdate(() => {
        for (const id of ids) apply(id);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
}
