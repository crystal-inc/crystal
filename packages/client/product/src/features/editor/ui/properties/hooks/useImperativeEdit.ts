import { useCallback } from 'react';
import { useCanvasRuntime } from '@/features/editor/core/hooks/useCanvasRuntime';

/**
 * Discrete imperative multi-id write fan-out.
 *
 * Fans an imperative `apply(id)` (a direct graph mutation) out across every id
 * in `ids` as one logical workspace action with one undo entry that reverts
 * every id together. Unlike {@link useEditSelection} (the
 * patch-based, batch-on-release path), this does NOT preview on the overlay — it
 * writes the committed graph directly on every call.
 *
 * It is the home for discrete callers whose writes are not component patches:
 * collection ops (`useFill` / `useStroke` / `useEffects` — insert/remove/reorder
 * change array length), structural ops (`useAutoLayout`), and per-type fields
 * whose operations are inherently discrete. Continuous pointer edits use
 * `useEditSelection` and its owner-scoped overlay preview.
 *
 * One id or many, the behaviour is identical. Empty ids: no-op.
 */
export function useImperativeEdit(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const { capturePropertyEditState } = useCanvasRuntime();
  const key = ids.join(',');
  return useCallback(
    (label, apply) => {
      if (ids.length === 0) return;
      const state = capturePropertyEditState();
      if (!state) return;
      void state.commit(label, () => {
        for (const id of ids) apply(id);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, capturePropertyEditState],
  );
}
