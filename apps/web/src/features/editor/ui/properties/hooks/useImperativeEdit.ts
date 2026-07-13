import { useCallback } from 'react';
import { useLiveGesture } from '@/features/editor/core/workspace/useLiveGesture';

/**
 * Transitional imperative multi-id write fan-out.
 *
 * Fans an imperative `apply(id)` (a direct graph mutation) out across every id
 * in `ids` as ONE discrete `doc.atomic` (via the live gesture's `run` shim):
 * all per-id writes land in one Yjs transaction (one shadow rebuild, one undo
 * entry that reverts every id together). Unlike {@link useEditSelection} (the
 * patch-based, batch-on-release path), this does NOT preview on the overlay — it
 * writes the committed graph directly on every call.
 *
 * It is the home for callers whose writes aren't yet component PATCHES:
 * collection ops (`useFill` / `useStroke` / `useEffects` — insert/remove/reorder
 * change array length), structural ops (`useAutoLayout`), and per-type fields
 * whose overlay preview isn't wired yet. Those stay on this discrete path so a
 * live scrub still updates the canvas per frame (at the cost of one undo entry
 * per frame) until they migrate to `useEditSelection` + the overlay preview.
 *
 * One id or many, the behaviour is identical. Empty ids: no-op.
 */
export function useImperativeEdit(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const { run } = useLiveGesture();
  const key = ids.join(',');
  return useCallback(
    (label, apply) => {
      if (ids.length === 0) return;
      run(label, () => {
        for (const id of ids) apply(id);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, run],
  );
}
