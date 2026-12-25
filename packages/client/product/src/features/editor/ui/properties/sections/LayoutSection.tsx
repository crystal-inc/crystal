import { useState, type ReactNode } from 'react';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  getAutoLayoutConfigByType,
  type ConstraintValue,
} from '@repo/engine/nodes';
import { Link } from '@repo/ui-kit/icons';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { PanelToggleButton } from '../components/PanelToggleButton';
import { useAutoLayout, useLayoutChild } from '../hooks/useAutoLayout';
import { useConstraints } from '../hooks/useConstraints';
import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { AlignDistributeInputs } from './AlignDistributeInputs';
import { AutoLayoutSection } from './AutoLayoutSection';
import { ConstraintsSection } from './ConstraintsSection';
import { ConstraintsToggleButton } from './ConstraintsToggleButton';
import { SizeInputs } from './SizeInputs';
import {
  SizeLimitInputs,
  SizeLimitsToggle,
  hasSizeLimit,
} from './SizeLimitInputs';
import { TransformInputs } from './TransformInputs';

/**
 * The Layout section, present for every node, under the row that aligns it:
 * where the node is, how big it is and how it is turned, two fields to a row;
 * then, for a node that can host auto layout, the layout's own controls; and
 * last, whether it clips its content and whether it leaves the flow it is in.
 *
 * What is rarely changed waits behind a header toggle: the aspect-ratio lock
 * (a panel preference, not document state), the constraints that pin the node
 * to its parent, and the min / max size clamps. Clamps are offered to a child
 * inside an auto layout (whatever its type) and to an auto layout frame
 * clamping its own size; both read and write the same `layoutChild.bounds`, so
 * the toggle appears once however both apply.
 */
export function LayoutSection({
  selection,
  graph,
}: {
  selection: PropertyPanelSelection;
  graph?: SceneGraphLike | null;
}) {
  const { isLineOrArrow } = useTransform(selection.targets);
  const { hasAutoLayout } = useAutoLayout(selection.targets);
  const { isInsideAutoLayout, sizeLimits, setSizeLimit } = useLayoutChild(
    selection.targets,
  );
  const { canConstrain, horizontal, vertical } = useConstraints(
    selection.targets,
  );
  const [ratioLocked, setRatioLocked] = useState(false);
  const [showConstraints, setShowConstraints] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const firstNodeType = selection.nodes[0]?.type;
  const hostsAutoLayout = firstNodeType
    ? getAutoLayoutConfigByType(firstNodeType).hosts
    : false;
  // A layout child's clamps answer to its participation decision (an instance
  // layer the main component controls shows them disabled); an auto layout
  // frame's own clamps carry no extra gate.
  const childLimitsAvailability = isInsideAutoLayout
    ? selection.property(PROPERTY_TARGET.layoutChild.participation)
    : null;
  const offersChildLimits = !!childLimitsAvailability?.supported;
  const offersOwnLimits =
    hostsAutoLayout && hasAutoLayout && !isInsideAutoLayout;
  const offersLimits = (offersChildLimits || offersOwnLimits) && !!sizeLimits;
  const limitsOpen = offersLimits && (showLimits || hasSizeLimit(sizeLimits));
  const gateLimits = (control: ReactNode) =>
    childLimitsAvailability ? (
      <PropertyDecisionBoundary availability={childLimitsAvailability}>
        {control}
      </PropertyDecisionBoundary>
    ) : (
      control
    );
  const gateConstraints = (control: ReactNode) => (
    <PropertyDecisionBoundary
      availability={selection.property(PROPERTY_TARGET.constraints.horizontal)}
    >
      {control}
    </PropertyDecisionBoundary>
  );

  return (
    <>
      {/* Layers inside an instance are placed by their main component. */}
      {selection.nodeIds.length === selection.targets.length && (
        <AlignDistributeInputs ids={selection.nodeIds} />
      )}
      <Properties.Section
        label='Layout'
        action={
          <div className='flex items-center'>
            {/* Lines and arrows have no ratio to keep. */}
            {!isLineOrArrow && (
              <PanelToggleButton
                active={ratioLocked}
                label='Lock aspect ratio'
                tooltipSize='compact'
                icon={<Link size={14} />}
                onClick={() => setRatioLocked((locked) => !locked)}
              />
            )}
            {canConstrain &&
              gateConstraints(
                <ConstraintsToggleButton
                  open={showConstraints}
                  onToggle={() => setShowConstraints((open) => !open)}
                  horizontal={sharedConstraint(horizontal)}
                  vertical={sharedConstraint(vertical)}
                />,
              )}
            {offersLimits &&
              gateLimits(
                <SizeLimitsToggle
                  selection={selection}
                  open={limitsOpen}
                  onToggle={() => setShowLimits(!limitsOpen)}
                />,
              )}
          </div>
        }
      >
        <Properties.Stack>
          <TransformInputs
            selection={selection}
            graph={graph}
            size={
              <SizeInputs selection={selection} ratioLocked={ratioLocked} />
            }
          />
          {canConstrain &&
            showConstraints &&
            gateConstraints(<ConstraintsSection selection={selection} />)}
          {limitsOpen &&
            gateLimits(
              <SizeLimitInputs
                selection={selection}
                values={sizeLimits!}
                onCommit={setSizeLimit}
              />,
            )}
        </Properties.Stack>
        {/* Under the last fields there are: an auto layout's, or the frame's own. */}
        {!hasAutoLayout && <LayoutFlags selection={selection} />}
        {hostsAutoLayout && <AutoLayoutSection selection={selection} />}
        {hasAutoLayout && <LayoutFlags selection={selection} />}
      </Properties.Section>
    </>
  );
}

/** The yes-or-no layout properties, side by side in the fields' two columns. */
function LayoutFlags({ selection }: { selection: PropertyPanelSelection }) {
  const { clipContent, setClipContent } = useAutoLayout(selection.targets);
  const { isInsideAutoLayout, values, setIsAbsolute } = useLayoutChild(
    selection.targets,
  );
  const participation = values?.participation;
  return (
    <div className='grid grid-cols-2 gap-2 pt-2 empty:hidden'>
      <PropertyDecisionBoundary
        availability={selection.property(PROPERTY_TARGET.children.clipContent)}
      >
        <Properties.Checkbox
          label='Clip content'
          checked={valueOrFallback(clipContent, false)}
          mixed={isMixed(clipContent)}
          onChange={setClipContent}
        />
      </PropertyDecisionBoundary>
      {/* A child can leave the flow of its auto layout and keep a position of
          its own. */}
      {isInsideAutoLayout && (
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.layoutChild.participation,
          )}
        >
          <Properties.Checkbox
            label='Absolute position'
            checked={valueOrFallback(participation, 'flow') === 'absolute'}
            mixed={isMixed(participation)}
            onChange={setIsAbsolute}
          />
        </PropertyDecisionBoundary>
      )}
    </div>
  );
}

/** The constraint the selected nodes share, for the toggle's glyph. */
function sharedConstraint(
  value: ReturnType<typeof useConstraints>['horizontal'],
): ConstraintValue | undefined {
  return isMixed(value) ? undefined : (value as ConstraintValue | undefined);
}
