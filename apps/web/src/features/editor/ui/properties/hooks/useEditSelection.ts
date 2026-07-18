import { useCallback } from 'react';
import type { NodeComponents } from '@repo/engine/nodes';
import type { NodeLiveEditIntent } from '@repo/renderer';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';

/**
 * Patch-based multi-id write fan-out — the batch-on-release path.
 *
 * Turns a per-id component patch into node live-edit intents and hands them to
 * `useLiveEditSession().write`. During a scrub the fan-out previews
 * every frame on the overlay and lands as a SINGLE undo entry on pointer
 * release (pause-proof — see `useLiveEditSession`); a typed field commit writes
 * one logical workspace action directly. Either way `label` names the single
 * undo entry reverting every targeted id together.
 *
 * `patchFor(id)` returns the component patch to layer over that node (a partial
 * component is fine — both the overlay merge and the commit's `updateComponent`
 * field-merge it), or `undefined` to skip the id. One id or many, the behaviour
 * is identical. Empty ids: no-op.
 *
 * Discrete collection and structural operations use {@link useImperativeEdit};
 * continuous component patches use this owner-scoped preview path.
 */
export function useEditSelection(
  ids: readonly string[],
): (label: string, patchFor: (id: string) => Partial<NodeComponents> | undefined) => void {
  const { write } = useLiveEditSession();
  const key = ids.join(',');
  return useCallback(
    (label, patchFor) => {
      if (ids.length === 0) return;
      const targets: NodeLiveEditIntent[] = [];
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
