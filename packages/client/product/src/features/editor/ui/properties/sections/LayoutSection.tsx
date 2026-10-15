import { useId, useState, type ReactNode } from 'react';
import { getAutoLayoutConfigByType } from '@repo/engine/nodes';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { valueOrFallback } from '@/features/editor/core/utils/mixed';
import { useAutoLayout, useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import {
  AutoLayoutDetails,
  AutoLayoutModeSelector,
  AutoLayoutSettings,
  AutoLayoutSettingsToggle,
} from './AutoLayoutSection';
import { SizeInputs } from './SizeInputs';
import {
  SizeLimitInputs,
  SizeLimitsToggle,
  hasSizeLimit,
} from './SizeLimitInputs';

/**
 * The Layout section, present for every node: its size first; then, for a
 * node that can host auto layout, the layout mode and the layout's own
 * controls; and last, whether a container clips its content.
 *
 * Min / max size clamps live here too, behind one header toggle: offered to a
 * child inside an auto layout (whatever its type) and to an auto layout frame
 * clamping its own size, as in Figma. Both read and write the same
 * `layoutChild.bounds`, so the toggle appears once however both apply.
 */
export function LayoutSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { clipContent, setClipContent, hasAutoLayout } = useAutoLayout(
    selection.targets,
  );
  const { isInsideAutoLayout, sizeLimits, setSizeLimit } = useLayoutChild(
    selection.targets,
  );
  const [showLimits, setShowLimits] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const clipContentInputId = useId();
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
  const offersSettings = hostsAutoLayout && hasAutoLayout;
  const limitsOpen = offersLimits && (showLimits || hasSizeLimit(sizeLimits));
  const gateLimits = (control: ReactNode) =>
    childLimitsAvailability ? (
      <PropertyDecisionBoundary availability={childLimitsAvailability}>
        {control}
      </PropertyDecisionBoundary>
    ) : (
      control
    );

  return (
    <Properties.Section
      label='Layout'
      action={
        offersLimits || offersSettings ? (
          <div className='flex items-center gap-0.5'>
            {offersLimits &&
              gateLimits(
                <SizeLimitsToggle
                  selection={selection}
                  open={limitsOpen}
                  onToggle={() => setShowLimits(!limitsOpen)}
                />,
              )}
            {offersSettings && (
              <AutoLayoutSettingsToggle
                open={settingsOpen}
                onToggle={() => setSettingsOpen((open) => !open)}
              />
            )}
          </div>
        ) : undefined
      }
    >
      <Properties.Stack gap='1.5'>
        <SizeInputs selection={selection} />
        {limitsOpen &&
          gateLimits(
            <SizeLimitInputs
              selection={selection}
              values={sizeLimits!}
              onCommit={setSizeLimit}
            />,
          )}

        {hostsAutoLayout && (
          // More room above the mode, setting it apart from the size; the
          // wrapper collapses when the selector renders nothing.
          <div className='pt-1.5 empty:hidden'>
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayout,
              )}
            >
              <AutoLayoutModeSelector selection={selection} />
            </PropertyDecisionBoundary>
          </div>
        )}

        {hostsAutoLayout && (
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
            )}
          >
            <AutoLayoutDetails selection={selection} />
          </PropertyDecisionBoundary>
        )}

        {offersSettings && settingsOpen && (
          <AutoLayoutSettings selection={selection} />
        )}

        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.clipContent,
          )}
        >
          <Properties.Field>
            <div className='inline-flex items-center gap-2.5'>
              <label
                htmlFor={clipContentInputId}
                className='cursor-pointer text-control text-foreground-secondary'
              >
                Clip content
              </label>
              <Toggle
                id={clipContentInputId}
                checked={valueOrFallback(clipContent, false)}
                onChange={setClipContent}
                checkedColor='black'
                // The size of the panel's other small controls' icons.
                className='!h-3.5 !w-3.5'
              />
            </div>
          </Properties.Field>
        </PropertyDecisionBoundary>
      </Properties.Stack>
    </Properties.Section>
  );
}
