import { Tooltip } from '@repo/ui-kit/overlays';
import type { SceneGraphLike } from '@repo/engine/scene';
import { useState, type ReactNode } from 'react';
import { RotateCw, FlipHorizontal2, FlipVertical2 } from '@repo/ui-kit/icons';
import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { ConstraintsToggleButton } from './ConstraintsToggleButton';
import { ConstraintsSection } from './ConstraintsSection';
import { AbsolutePositionIcon } from './icons/AbsolutePositionIcon';
import { useConstraints } from '../hooks/useConstraints';
import { useLayoutChild } from '../hooks/useAutoLayout';
import { PanelToggleButton } from '../components/PanelToggleButton';
import type { ConstraintValue } from '@repo/engine/nodes';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { MixedValuesPopover } from '../components/MixedValuesPopover';
import { PositionDetails } from '../components/TransformPositionInputs';
import { roundPanelValue } from '../utils/roundPanelValue';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';

/** Scrubbing a rotation clicks into every eighth of a turn: 0°, 45°, 90°, … */
const ROTATION_HAPTICS = { detentEvery: 45 } as const;

/**
 * One-shot transform action button. Intentionally has NO active/toggled state.
 * For flip actions, flipH and flipV share the same canonical bit
 * (`flipHorizontal`) plus a rotation delta, so neither button can
 * stand-alone-represent "is currently flipped along this axis". Visual feedback
 * comes from the canvas + rotation field, not from the button.
 */
function TransformActionButton({
  onClick,
  label,
  icon,
}: {
  onClick: () => void;
  label: string;
  icon: ReactNode;
}): ReactNode {
  return (
    <Tooltip label={label} size='compact'>
      <button
        type='button'
        onClick={onClick}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={label}
        className='flex h-control min-w-0 flex-1 cursor-pointer items-center justify-center text-foreground-muted transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]'
      >
        {icon}
      </button>
    </Tooltip>
  );
}

export function TransformInputs({
  selection,
  graph: resolvedGraph,
}: {
  selection: PropertyPanelSelection;
  graph?: SceneGraphLike | null;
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
  // Constraints are rarely changed, so they hide behind a toggle beside X/Y.
  // `canConstrain` gates the toggle; the open-state is LOCAL because both the
  // toggle AND the revealed section live here — nothing to lift or prop-drill.
  const {
    canConstrain,
    horizontal: hRaw,
    vertical: vRaw,
  } = useConstraints(selection.targets);
  const constraintH = isMixed(hRaw)
    ? undefined
    : (hRaw as ConstraintValue | undefined);
  const constraintV = isMixed(vRaw)
    ? undefined
    : (vRaw as ConstraintValue | undefined);
  const [constraintsOpen, setConstraintsOpen] = useState(false);
  // Inside auto layout a child can leave the flow and keep its own position —
  // Figma's "Ignore auto layout" — offered here, beside the position it frees.
  const {
    isInsideAutoLayout,
    values: layoutChild,
    setIsAbsolute,
  } = useLayoutChild(selection.targets);
  const participation = layoutChild?.participation;
  const isAbsolute = valueOrFallback(participation, 'flow') === 'absolute';
  const hasPositionGutter = canConstrain || isInsideAutoLayout;

  const absoluteToggle = isInsideAutoLayout ? (
    <PropertyDecisionBoundary
      availability={selection.property(
        PROPERTY_TARGET.layoutChild.participation,
      )}
    >
      <PanelToggleButton
        active={isAbsolute}
        label='Toggle absolute position'
        description='Ignore auto layout — keep this position'
        icon={<AbsolutePositionIcon size={12} />}
        onClick={() => setIsAbsolute(isMixed(participation) || !isAbsolute)}
      />
    </PropertyDecisionBoundary>
  ) : null;
  // One toggle per row, so neither row's field is squeezed: constraints beside
  // Y (they pin the position), absolute beside the transform actions — or
  // beside Y when it is the only one.
  const positionToggles: [ReactNode, ReactNode] = canConstrain
    ? [
        <PropertyDecisionBoundary
          key='constraints'
          availability={selection.property(
            PROPERTY_TARGET.constraints.horizontal,
          )}
        >
          <ConstraintsToggleButton
            open={constraintsOpen}
            onToggle={() => setConstraintsOpen((open) => !open)}
            horizontal={constraintH}
            vertical={constraintV}
          />
        </PropertyDecisionBoundary>,
        absoluteToggle,
      ]
    : [absoluteToggle, null];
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
    <div
      data-transform-section=''
      className='px-3 pb-2.5 pt-2.5'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <Properties.Stack gap='1.5'>
        {/* No gutter on this block: the X | Y divider stays on the panel's
            centre line, and the constraints toggle narrows the Y column
            instead of the whole block. */}
        <Properties.Field>
          <div className='relative'>
            <div
              aria-hidden='true'
              className='pointer-events-none absolute inset-y-0 left-1/2 border-l border-[var(--panel-separator)]'
            />
            <Properties.Stack gap='1.5'>
              <div
                data-transform-column='position'
                className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
              >
                <div className='min-w-0 pr-2'>
                  <PropertyDecisionBoundary
                    availability={selection.property(
                      PROPERTY_TARGET.transform.x,
                    )}
                  >
                    <PropertyInput
                      nodeId={positionReadOnly ? undefined : firstId}
                      sceneTarget={singleSceneTarget}
                      target={
                        positionReadOnly
                          ? undefined
                          : { kind: 'transform', field: 'x' }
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
                </div>
                <div className='flex min-w-0 items-center gap-1.5 pl-2'>
                  <div className='min-w-0 flex-1'>
                    <PropertyDecisionBoundary
                      availability={selection.property(
                        PROPERTY_TARGET.transform.y,
                      )}
                    >
                      <PropertyInput
                        nodeId={positionReadOnly ? undefined : firstId}
                        sceneTarget={singleSceneTarget}
                        target={
                          positionReadOnly
                            ? undefined
                            : { kind: 'transform', field: 'y' }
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
                  </div>
                  {hasPositionGutter && (
                    // The gutter's own width, so its toggles line up with the
                    // gutter buttons of the sections below.
                    <div
                      className='flex shrink-0 items-center justify-end gap-0.5'
                      style={{ minWidth: 'var(--panel-gutter)' }}
                    >
                      {positionToggles[0]}
                    </div>
                  )}
                </div>
              </div>

              <div
                data-transform-actions
                className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
              >
                <div className='min-w-0 pr-2'>
                  <PropertyDecisionBoundary
                    availability={selection.property(
                      PROPERTY_TARGET.transform.rotation,
                    )}
                  >
                    <PropertyInput
                      // Rotation needs the same source metadata as X/Y and W/H so
                      // token bindings remain visible and detachable in this panel.
                      nodeId={firstId}
                      sceneTarget={singleSceneTarget}
                      target={{ kind: 'transform', field: 'rotation' }}
                      label={<RotateCw size={12} />}
                      ariaLabel='Rotation'
                      value={valueOrFallback<number>(rotation, 0)}
                      onChange={setRotation}
                      suffix='°'
                      haptics={ROTATION_HAPTICS}
                      mixed={isMixed(rotation)}
                      mixedDetails={rotationPopover}
                    />
                  </PropertyDecisionBoundary>
                </div>
                {/* Ends where Y ends, with the second position toggle beside it. */}
                <div className='flex min-w-0 items-center gap-1.5 pl-2'>
                  <div
                    data-transform-action-buttons
                    className='flex min-w-0 flex-1 overflow-hidden rounded-md [&>button+button]:border-l [&>button+button]:border-[var(--panel-separator)]'
                    style={{ background: 'var(--panel-input-bg)' }}
                  >
                    <PropertyDecisionBoundary
                      availability={selection.property(
                        PROPERTY_TARGET.transform.rotation,
                      )}
                    >
                      <TransformActionButton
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
                      <TransformActionButton
                        onClick={toggleFlipHorizontal}
                        label='Flip horizontal'
                        icon={<FlipHorizontal2 size={14} />}
                      />
                      <TransformActionButton
                        onClick={toggleFlipVertical}
                        label='Flip vertical'
                        icon={<FlipVertical2 size={14} />}
                      />
                    </PropertyDecisionBoundary>
                  </div>
                  {hasPositionGutter && (
                    <div
                      className='flex shrink-0 items-center justify-end'
                      style={{ minWidth: 'var(--panel-gutter)' }}
                    >
                      {positionToggles[1]}
                    </div>
                  )}
                </div>
              </div>
            </Properties.Stack>
          </div>
        </Properties.Field>

        {constraintsOpen && (
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.constraints.horizontal,
            )}
          >
            <Properties.Field className='mt-1.5'>
              <ConstraintsSection selection={selection} />
            </Properties.Field>
          </PropertyDecisionBoundary>
        )}
      </Properties.Stack>
    </div>
  );
}
