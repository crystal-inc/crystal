import { useCallback } from 'react';
import { useLiveGesture } from '@/features/editor/core/workspace/useLiveGesture';

/**
 * Returns a multi-id write fan-out helper.
 *
 * Fans `apply` out across every id in `ids` through the live-scrub session
 * (`useLiveGesture`). All per-id writes land in ONE Yjs transaction (one shadow
 * rebuild). During a scrub the fan-out previews every frame and lands as a
 * SINGLE undo entry on pointer release (pause-proof — see `useLiveGesture`); a
 * typed field commit writes one atomic directly. Either way `label` names the
 * undo entry.
 *
 * One id or many, the behavior is identical. Empty ids: no-op.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, apply: (id: string) => void) => void {
  const { run } = useLiveGesture();
  const key = ids.join(',');
  return useCallback(
    (label, apply) => {
      if (ids.length === 0) return;
      run(
        label,
        () => {
          for (const id of ids) apply(id);
        },
        ids,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, run],
  );
}
