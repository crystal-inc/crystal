import type { SceneGraphLike } from '@repo/engine/scene';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks/useSelectedScene';
import { useAuthoredEditProjection } from '@/features/editor/core/hooks/useAuthoredEditProjection';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { MixedValuesPopover } from './MixedValuesPopover';
import { getNodePanelPosition } from '../utils/nodePanelPosition';

// Mounted only while a Mixed field's details are open. It has its own complete
// subscription so the per-node list stays live even when the scalar stays Mixed.
export function PositionDetails({
  selection,
  axis,
  graph,
}: {
  selection: PropertyPanelSelection;
  axis: 'x' | 'y';
  graph: SceneGraphLike | null;
}) {
  const current = useResolvedSceneTargets(
    selection.positionSource === 'canonical'
      ? selection.targets.map(({ target }) => target)
      : [],
    'all',
  ).targets;
  const projected = useAuthoredEditProjection(graph, selection.targets);
  const targets =
    selection.positionSource === 'canonical' ? current : projected;
  return (
    <MixedValuesPopover
      getItems={() =>
        targets.map(({ node }) => ({
          id: node.id,
          name: node.name,
          display: Math.round(
            Math.round(getNodePanelPosition(node)[axis] * 1e10) / 1e10,
          ),
        }))
      }
    />
  );
}
