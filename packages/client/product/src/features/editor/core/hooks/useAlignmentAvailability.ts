import { useMemo } from 'react';
import {
  alignStatus,
  canDistributeNodes,
  type AlignStatus,
} from '@repo/engine/operations';
import { nodeSceneTargets } from '@repo/engine/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useSceneGraph } from './useSelectedScene';
import { useSceneTargetRevision } from './useSceneTargetRevision';

export interface AlignmentAvailability {
  /** Whether an align moves the selection, and if not, why. */
  readonly align: AlignStatus;
  /** Whether Shift-click, aligning within each parent, moves anything. */
  readonly canAlignToParent: boolean;
  readonly canDistribute: boolean;
}

const UNAVAILABLE: AlignmentAvailability = {
  align: 'unavailable',
  canAlignToParent: false,
  canDistribute: false,
};

/**
 * Which align and distribute actions the selected layers admit, judged by the
 * engine on the same alignment set the operations move. It re-reads when the
 * layers or their ancestors change (participation, visibility, auto layout,
 * reparenting), not when they only move.
 */
export function useAlignmentAvailability(
  ids: readonly string[],
): AlignmentAvailability {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const key = ids.join('\n');
  // `key` is the stable identity of `ids`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const targets = useMemo(() => nodeSceneTargets(ids), [key]);
  const revision = useSceneTargetRevision(
    doc,
    graph,
    targets,
    key,
    'except-position',
  );
  return useMemo(
    () =>
      graph
        ? {
            align: alignStatus(graph, ids),
            canAlignToParent: alignStatus(graph, ids, 'parent') === 'available',
            canDistribute: canDistributeNodes(graph, ids),
          }
        : UNAVAILABLE,
    // `revision` moves when what the engine reads changes; `key` stands for ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, revision, key],
  );
}
