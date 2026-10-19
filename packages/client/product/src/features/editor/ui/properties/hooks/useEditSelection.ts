import { useLiveSceneTargets } from '../../../core/hooks/useLiveSceneTargets';
import { useCallback } from 'react';
import type { EditIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';

/**
 * Build one atomic semantic edit batch for every selected node.
 *
 * During a gesture the batch is projected through the LocalScene overlay and
 * the final batch is committed as one undo entry on release. Outside a gesture
 * the same intents are committed as one discrete workspace action.
 */
export function useEditSelection(
  targets: readonly ResolvedSceneTarget[],
): (
  label: string,
  intentsFor: (
    target: ResolvedSceneTarget,
  ) => EditIntent | readonly EditIntent[] | undefined,
) => void {
  const { write } = useLiveEditSession();
  const readTargets = useLiveSceneTargets(targets);
  return useCallback(
    (label, intentsFor) => {
      const live = readTargets();
      if (live.length === 0) return;
      const intents: EditIntent[] = [];
      for (const target of live) {
        const next = intentsFor(target);
        if (next === undefined) continue;
        if (Array.isArray(next)) intents.push(...next);
        else intents.push(next as EditIntent);
      }
      write(label, intents);
    },
    [readTargets, write],
  );
}
