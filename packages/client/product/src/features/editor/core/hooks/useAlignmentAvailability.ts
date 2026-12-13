import { canAlignNodes, canDistributeNodes } from '@repo/engine/operations';
import { useSceneGraph } from './useSelectedScene';

export interface AlignmentAvailability {
  readonly canAlign: boolean;
  readonly canDistribute: boolean;
}

const UNAVAILABLE: AlignmentAvailability = {
  canAlign: false,
  canDistribute: false,
};

/**
 * Which align and distribute actions the selected layers admit, judged by the
 * engine on the same alignment set the operations move.
 */
export function useAlignmentAvailability(
  ids: readonly string[],
): AlignmentAvailability {
  const graph = useSceneGraph();
  if (!graph) return UNAVAILABLE;
  return {
    canAlign: canAlignNodes(graph, ids),
    canDistribute: canDistributeNodes(graph, ids),
  };
}
