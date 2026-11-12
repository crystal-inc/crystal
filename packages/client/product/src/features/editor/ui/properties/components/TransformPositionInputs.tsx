import type { SceneGraphLike } from '@repo/engine/scene';
import {
  useSceneGraph,
  useResolvedSceneTargets,
} from '@/features/editor/core/hooks/useSelectedScene';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { useAuthoredEditProjection } from '@/features/editor/core/hooks/useAuthoredEditProjection';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { PropertyInput } from '../inputs';
import { Properties } from '../index';
import { MixedValuesPopover } from './MixedValuesPopover';
import { getNodePanelPosition } from '../utils/nodePanelPosition';
import type { useTransform } from '../hooks/useTransform';

type Binding = Pick<
  ReturnType<typeof useTransform>,
  'setX' | 'setY' | 'positionReadOnly'
>;
const coordinateClassName =
  'coordinate-input !h-5 !gap-0.5 !px-1 !text-caption cursor-text [&_input]:!text-left [&_input]:text-caption [&_input]:font-[350] [&_input]:text-foreground-subtle focus-within:[&_input]:text-foreground-secondary';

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

export function TransformPositionInputs({
  selection,
  binding,
  graph: resolvedGraph,
  placement = 'section',
}: {
  selection: PropertyPanelSelection;
  binding: Binding;
  graph?: SceneGraphLike | null;
  placement?: 'header' | 'section';
}) {
  const committedGraph = useSceneGraph();
  const graph = resolvedGraph === undefined ? committedGraph : resolvedGraph;
  const position = useAuthoredPosition(
    graph,
    selection.targets,
    selection.positionSource ?? 'snapshot',
  );
  const { positionReadOnly, setX, setY } = binding;
  const header = placement === 'header';
  const singleTarget =
    selection.targets.length === 1 ? selection.targets[0]?.target : undefined;
  const fields = (['x', 'y'] as const).map((axis) => (
    <div
      key={axis}
      className={
        header ? 'contents' : axis === 'x' ? 'min-w-0 pr-2' : 'min-w-0 pl-2'
      }
    >
      <PropertyDecisionBoundary
        availability={selection.property(PROPERTY_TARGET.transform[axis])}
      >
        <PropertyInput
          nodeId={positionReadOnly ? undefined : selection.bindingNodeId}
          sceneTarget={singleTarget}
          target={
            positionReadOnly ? undefined : { kind: 'transform', field: axis }
          }
          label={axis.toUpperCase()}
          labelTooltip={axis === 'x' ? 'X position' : 'Y position'}
          showUnboundTokenPicker={false}
          value={valueOrFallback<number>(position[axis], 0)}
          onChange={axis === 'x' ? setX : setY}
          readOnly={positionReadOnly}
          mixed={isMixed(position[axis])}
          mixedDetails={
            selection.targets.length < 2 ? undefined : (
              <PositionDetails
                graph={graph}
                selection={selection}
                axis={axis}
              />
            )
          }
          {...(header
            ? {
                variant: 'inline' as const,
                className: coordinateClassName,
                invalidSourcePolicy: 'discard' as const,
              }
            : {})}
        />
      </PropertyDecisionBoundary>
    </div>
  ));
  return header ? (
    <div className='-ml-1 -mt-0.5 flex min-w-0 items-center gap-1'>
      {fields}
    </div>
  ) : (
    <Properties.Field>
      <div
        data-transform-column='position'
        className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
      >
        {fields}
      </div>
    </Properties.Field>
  );
}
