import { useCallback } from 'react';
import type { NodeComponents } from '@repo/engine/nodes';
import type { GestureTarget } from '@repo/renderer';
import { useLiveGesture } from '@/features/editor/core/workspace/useLiveGesture';

/**
 * Patch-based multi-id write fan-out — the batch-on-release path.
 *
 * Turns a per-id component PATCH into `GestureTarget`s and hands them to the
 * live gesture (`useLiveGesture().write`). During a scrub the fan-out previews
 * every frame on the overlay and lands as a SINGLE undo entry on pointer
 * release (pause-proof — see `useLiveGesture`); a typed field commit writes one
 * atomic directly. Either way `label` names the undo entry, and all per-id
 * writes land in ONE transaction (one shadow rebuild, one undo entry reverting
 * every id together).
 *
 * `patchFor(id)` returns the component patch to layer over that node (a partial
 * component is fine — both the overlay merge and the commit's `updateComponent`
 * field-merge it), or `undefined` to skip the id. One id or many, the behaviour
 * is identical. Empty ids: no-op.
 *
 * Callers whose writes aren't component patches yet (collection insert/remove,
 * structural ops) use {@link useImperativeEdit} instead — the discrete
 * per-frame path — until they migrate here.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, patchFor: (id: string) => Partial<NodeComponents> | undefined) => void {
  const { write } = useLiveGesture();
  const key = ids.join(',');
  return useCallback(
    (label, patchFor) => {
      if (ids.length === 0) return;
      const targets: GestureTarget[] = [];
      for (const id of ids) {
        const patch = patchFor(id);
        if (patch) targets.push({ kind: 'node', id, patch });
      }
      write(label, targets);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, write],
  );
}
