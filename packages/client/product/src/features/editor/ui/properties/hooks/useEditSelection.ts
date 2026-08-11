import { useCallback } from 'react';
import type { EditIntent } from '@repo/engine/operations';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';

/**
 * Build one atomic semantic edit batch for every selected node.
 *
 * During a gesture the batch is projected through the LocalScene overlay and
 * the final batch is committed as one undo entry on release. Outside a gesture
 * the same intents are committed as one discrete workspace action.
 */
export function useEditSelection(
  ids: readonly string[],
): (
  label: string,
  intentsFor: (id: string) => EditIntent | readonly EditIntent[] | undefined,
) => void {
  const { write } = useLiveEditSession();
  const key = ids.join(',');
  return useCallback(
    (label, intentsFor) => {
      if (ids.length === 0) return;
      const intents: EditIntent[] = [];
      for (const id of ids) {
        const next = intentsFor(id);
        if (next === undefined) continue;
        if (Array.isArray(next)) intents.push(...next);
        else intents.push(next as EditIntent);
      }
      write(label, intents);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, write],
  );
}
