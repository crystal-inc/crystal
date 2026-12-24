import type { SceneGraphLike } from '@repo/engine/scene';
import type { ReactNode } from 'react';
import {
  AngleIcon,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
} from '@repo/ui-kit/icons';
import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { ActionButton, ActionGroup } from '../components/ActionGroup';
import { MixedValuesPopover } from '../components/MixedValuesPopover';
import { PositionDetails } from '../components/PositionDetails';
import { roundPanelValue } from '../utils/roundPanelValue';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Where a node is, how big it is and how it is turned, two by two: X and Y, its
 * size, then the angle and the rotate / flip actions.
 */
export function TransformInputs({
  selection,
  graph: resolvedGraph,
  size,
}: {
  selection: PropertyPanelSelection;
  graph?: SceneGraphLike | null;
  /** The width and height fields: the second row. */
  size?: ReactNode;
}) {
  const committedGraph = useSceneGraph();
  const graph = resolvedGraph === undefined ? committedGraph : resolvedGraph;
  // Position is read on its own subscription (the selection is resolved
  // without it), so a drag does not re-render the whole inspector.
  const { x, y } = useAuthoredPosition(
    graph,
    selection.targets,
    selection.positionSource ?? 'snapshot',
  );
  const {
    rotation,
    positionReadOnly,
    exists,
    setX,
    setY,
    setRotation,
    rotate90,
    toggleFlipHorizontal,
    toggleFlipVertical,
  } = useTransform(selection.targets);
  const firstId = selection.bindingNodeId;
  const singleSceneTarget =
    selection.targets.length === 1 ? selection.targets[0]?.target : undefined;
  const { nodes } = selection;

  const positionPopover = (axis: 'x' | 'y') =>
    selection.targets.length < 2 ? undefined : (
      <PositionDetails graph={graph} selection={selection} axis={axis} />
    );
  const rotationPopover =
    selection.targets.length < 2 ? undefined : (
      <MixedValuesPopover
        getItems={() =>
          nodes.map((n) => ({
            id: n.id,
            name: n.name,
            display: `${roundPanelValue(n.components.transform.rotation)}°`,
          }))
        }
      />
    );
  if (!exists) return null;

  return (
    <div data-transform-section=''>
      <Properties.Grid>
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.transform.x)}
        >
          <PropertyInput
            nodeId={positionReadOnly ? undefined : firstId}
            sceneTarget={singleSceneTarget}
            target={
              positionReadOnly ? undefined : { kind: 'transform', field: 'x' }
            }
            label='X'
            labelTooltip='X position'
            showUnboundTokenPicker={false}
            invalidSourcePolicy='discard'
            value={valueOrFallback<number>(x, 0)}
            onChange={setX}
            readOnly={positionReadOnly}
            mixed={isMixed(x)}
            mixedDetails={positionPopover('x')}
          />
        </PropertyDecisionBoundary>
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.transform.y)}
        >
          <PropertyInput
            nodeId={positionReadOnly ? undefined : firstId}
            sceneTarget={singleSceneTarget}
            target={
              positionReadOnly ? undefined : { kind: 'transform', field: 'y' }
            }
            label='Y'
            labelTooltip='Y position'
            showUnboundTokenPicker={false}
            invalidSourcePolicy='discard'
            value={valueOrFallback<number>(y, 0)}
            onChange={setY}
            readOnly={positionReadOnly}
            mixed={isMixed(y)}
            mixedDetails={positionPopover('y')}
          />
        </PropertyDecisionBoundary>
        {size}
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.transform.rotation)}
        >
          <PropertyInput
            // Rotation needs the same source metadata as X/Y and W/H so
            // token bindings remain visible and detachable in this panel.
            nodeId={firstId}
            sceneTarget={singleSceneTarget}
            target={{ kind: 'transform', field: 'rotation' }}
            label={<AngleIcon />}
            ariaLabel='Rotation'
            value={valueOrFallback<number>(rotation, 0)}
            onChange={setRotation}
            suffix='°'
            mixed={isMixed(rotation)}
            mixedDetails={rotationPopover}
          />
        </PropertyDecisionBoundary>
        {/* Flips share one canonical bit plus a rotation, so neither button can
            say that the node is flipped along its axis. */}
        <ActionGroup label='Rotate and flip'>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.transform.rotation,
            )}
          >
            <ActionButton
              onClick={rotate90}
              label='Rotate 90°'
              icon={<RotateCw size={14} />}
            />
          </PropertyDecisionBoundary>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.transform.flipHorizontal,
            )}
          >
            <ActionButton
              onClick={toggleFlipHorizontal}
              label='Flip horizontal'
              icon={<FlipHorizontal2 size={14} />}
            />
            <ActionButton
              onClick={toggleFlipVertical}
              label='Flip vertical'
              icon={<FlipVertical2 size={14} />}
            />
          </PropertyDecisionBoundary>
        </ActionGroup>
      </Properties.Grid>
    </div>
  );
}
