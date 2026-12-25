import { useState, type ComponentType } from 'react';
import { PropertyInput } from '../inputs';
import { PaddingPairInputs } from '../inputs/PaddingPairInputs';
import { FIELD_WITH_END_INPUT, FieldWithEnd } from '../components/FieldWithEnd';
import { PanelToggleButton } from '../components/PanelToggleButton';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { autoLayoutCreationAvailability } from '@/features/editor/core/operations/autoLayoutSelectionAction';
import type {
  FlexDirection,
  FlexDistribution,
  FlexStacking,
} from '@repo/engine/layout';
import { type SelectOption } from '@repo/ui-kit/inputs/Select';
import { PropertySelect } from '../components/PropertySelect';
import {
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowRight,
  LinkCornersIcon,
  Minus,
  MoveHorizontal,
  MoveVertical,
  PaddingTopIcon,
  PaddingRightIcon,
  PaddingBottomIcon,
  PaddingLeftIcon,
  SlidersHorizontal,
  UnlinkCornersIcon,
  WrapText,
  type IconProps,
} from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import {
  FirstOnTopIcon,
  LastOnTopIcon,
  StrokeExcludedIcon,
  StrokeIncludedIcon,
} from './icons/AutoLayoutSettingsIcons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';

/** Both shared icons and our custom SVGs accept `IconProps` (size/color/…). */
type ModeIcon = ComponentType<IconProps>;

const DIRECTIONS: readonly {
  value: FlexDirection;
  title: string;
  Icon: ModeIcon;
}[] = [
  { value: 'vertical', title: 'Vertical layout', Icon: ArrowDown },
  { value: 'horizontal', title: 'Horizontal layout', Icon: ArrowRight },
];

/** Primary-axis distribution options. Labels follow CSS terminology,
 * while values stay in the renderer's compact current Flex vocabulary. */
const DISTRIBUTION_OPTIONS: SelectOption[] = [
  { value: 'between', label: 'Between' },
  { value: 'around', label: 'Around' },
  { value: 'evenly', label: 'Evenly' },
];

/** Which end of the flow paints on top. */
const STACKING_OPTIONS: readonly {
  value: FlexStacking;
  label: string;
  description: string;
  Icon: ModeIcon;
}[] = [
  {
    value: 'last-on-top',
    label: 'Last on top',
    description: 'Later layers cover earlier ones',
    Icon: LastOnTopIcon,
  },
  {
    value: 'first-on-top',
    label: 'First on top',
    description: 'Earlier layers cover later ones',
    Icon: FirstOnTopIcon,
  },
];

type InsideStroke = 'included' | 'excluded';

/** Whether Inside strokes count as layout insets. */
const INSIDE_STROKE_OPTIONS: readonly {
  value: InsideStroke;
  label: string;
  description: string;
  Icon: ModeIcon;
}[] = [
  {
    value: 'included',
    label: 'Included',
    description: 'Inside stroke pushes content in like padding',
    Icon: StrokeIncludedIcon,
  },
  {
    value: 'excluded',
    label: 'Excluded',
    description: 'Content runs under the inside stroke',
    Icon: StrokeExcludedIcon,
  },
];

/**
 * Auto layout, under its own quiet heading inside the Layout section. Without
 * a layout the heading adds one, in the direction the children already run in,
 * as the headings of paints and effects add theirs; with one it holds what is rarely changed (whether the
 * layout wraps, and its settings) and what takes the layout away, and the
 * layout's controls follow.
 */
export function AutoLayoutSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { hasAutoLayout, hasNoAutoLayout, addAutoLayout, removeAutoLayout } =
    useAutoLayout(selection.targets);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // A selection spanning layout and non-layout containers has no common legal
  // add/remove operation: either choice would silently destroy one subgroup.
  if (!hasAutoLayout && !hasNoAutoLayout) return null;

  const modeAvailability = selection.property(
    PROPERTY_TARGET.children.flexLayout,
  );
  const headingAvailability =
    !hasAutoLayout && !modeAvailability.decision.enabled
      ? autoLayoutCreationAvailability(selection.targets)
      : modeAvailability;
  return (
    <div className='pt-3'>
      {headingAvailability.supported ? (
        <div className={cn('flex h-6 items-center', hasAutoLayout && 'mb-1')}>
          <span className='min-w-0 flex-1 text-section-label font-medium text-app-menu'>
            Auto layout
          </span>
          <div
            // The other headings' actions, some of them in a boundary of their own.
            className='-mr-1 flex shrink-0 items-center justify-end [&_button]:size-[var(--panel-gutter)] [&_button]:text-app-menu [&_button>svg]:size-3.5'
          >
            {hasAutoLayout ? (
              <>
                <PropertyDecisionBoundary availability={headingAvailability}>
                  <WrapToggle selection={selection} />
                </PropertyDecisionBoundary>
                <PanelToggleButton
                  active={settingsOpen}
                  label='Auto layout settings'
                  tooltipSize='compact'
                  icon={<SlidersHorizontal size={14} />}
                  onClick={() => setSettingsOpen((open) => !open)}
                />
                <PropertyDecisionBoundary availability={headingAvailability}>
                  <IconButton
                    icon={Minus}
                    variant='compact'
                    tooltip='Remove auto layout'
                    tooltipSize='compact'
                    ariaLabel='Remove auto layout'
                    onClick={removeAutoLayout}
                  />
                </PropertyDecisionBoundary>
              </>
            ) : (
              <PropertyDecisionBoundary availability={headingAvailability}>
                <SectionAddButton
                  label='Add auto layout'
                  onClick={() => addAutoLayout()}
                />
              </PropertyDecisionBoundary>
            )}
          </div>
        </div>
      ) : null}
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
        )}
      >
        <AutoLayoutDetails selection={selection} />
        {settingsOpen && <AutoLayoutSettings selection={selection} />}
      </PropertyDecisionBoundary>
    </div>
  );
}

/** Whether a horizontal layout goes on in a new row once it runs out of room. */
function WrapToggle({ selection }: { selection: PropertyPanelSelection }) {
  const { layout, setWrap } = useAutoLayout(selection.targets);
  if (layout?.direction !== 'horizontal') return null;
  const wraps = valueOrFallback<boolean>(layout.wrap, false);
  return (
    <PanelToggleButton
      active={wraps}
      pressed={isMixed(layout.wrap) ? 'mixed' : wraps}
      label='Wrap'
      tooltip={wraps ? 'Disable wrap' : 'Enable wrap'}
      tooltipSize='compact'
      icon={<WrapText size={14} />}
      onClick={() => setWrap(isMixed(layout.wrap) || !layout.wrap)}
    />
  );
}

/** The controls of the layout the selected containers share, two to a row. */
export function AutoLayoutDetails({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const [perSidePadding, setPerSidePadding] = useState(false);
  const {
    hasAutoLayout,
    layout,
    setDirection,
    setAlignment,
    setDistribution,
    setGap,
    gapEdit,
    setCounterAxisSpacing,
    setCounterAxisMode,
    counterAxisGapEdit,
    patchPadding,
    paddingHorizontalEdit,
    paddingVerticalEdit,
    setPaddingTop,
    paddingTopEdit,
    setPaddingRight,
    paddingRightEdit,
    setPaddingBottom,
    paddingBottomEdit,
    setPaddingLeft,
    paddingLeftEdit,
  } = useAutoLayout(selection.targets);

  const firstId = selection.bindingNodeId;

  if (!hasAutoLayout) return null;

  // A numeric Gap has no active auto-spacing mode. Show Between as the default
  // suggestion without marking it selected until the user chooses a mode.
  const distribution: string = isMixed(layout!.distribution)
    ? '__mixed__'
    : layout!.distribution === 'packed'
      ? ''
      : layout!.distribution;
  const SpacingIcon =
    layout!.direction === 'vertical' ? MoveVertical : MoveHorizontal;
  const gapMode = layout!.gapMode;
  const autoGap = gapMode === 'auto';
  const gapModeAvailability = selection.property(
    PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
  );
  // The X in the alignment box: the same write as the Gap mode select.
  const toggleAutoSpacing = () => {
    if (isMixed(layout!.direction) || isMixed(gapMode)) return;
    if (!gapModeAvailability.supported) return;
    if (!gapModeAvailability.decision.enabled) return;
    setDistribution(autoGap ? 'packed' : 'between');
  };
  const gapModeOptions: SelectOption[] = [
    {
      value: 'fixed',
      label: isMixed(layout!.gap)
        ? 'Mixed'
        : String(Number(layout!.gap.toFixed(2))),
    },
    { value: 'auto', label: 'Auto' },
  ];
  // Wrap adds a row gap under the column gap; an unset one follows the gap.
  const rowGap = isMixed(layout!.counterAxisSpacing)
    ? layout!.counterAxisSpacing
    : (layout!.counterAxisSpacing ?? layout!.counterAxisLinkedGap);
  // Auto row gap shares the free cross space between rows (space-between).
  const rowGapMode = isMixed(layout!.counterAxisMode)
    ? layout!.counterAxisMode
    : layout!.counterAxisMode === 'space-between'
      ? 'auto'
      : 'fixed';
  const autoRowGap = rowGapMode === 'auto';
  const rowGapModeOptions: SelectOption[] = [
    {
      value: 'fixed',
      label: isMixed(rowGap) ? 'Mixed' : String(Number(rowGap.toFixed(2))),
    },
    { value: 'auto', label: 'Auto' },
  ];
  const rowGapInput = layout!.hasCounterAxis ? (
    <FieldWithEnd
      end={
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.mode,
          )}
        >
          <PropertySelect
            aria-label='Row gap mode'
            appearance='plain'
            className='w-4 shrink-0 [&>span]:sr-only'
            value={isMixed(rowGapMode) ? '' : rowGapMode}
            placeholder='Mixed'
            options={rowGapModeOptions}
            onChange={(value) =>
              setCounterAxisMode(value === 'auto' ? 'space-between' : 'auto')
            }
          />
        </PropertyDecisionBoundary>
      }
    >
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.gap,
        )}
      >
        <PropertyInput
          label={<AlignVerticalDistributeCenter size={12} />}
          ariaLabel='Row gap'
          value={valueOrFallback<number>(rowGap, 0)}
          mixed={
            isMixed(rowGapMode) || (rowGapMode === 'fixed' && isMixed(rowGap))
          }
          displayValueOverride={autoRowGap ? 'Auto' : undefined}
          onChange={setCounterAxisSpacing}
          onSpecialTextCommit={(text) => {
            if (text.toLowerCase() !== 'auto') return false;
            setCounterAxisMode('space-between');
            return true;
          }}
          editBinding={counterAxisGapEdit}
          precision={2}
          nodeId={firstId}
          target={{ kind: 'layout', field: 'counterAxisSpacing' }}
          {...FIELD_WITH_END_INPUT}
        />
      </PropertyDecisionBoundary>
    </FieldWithEnd>
  ) : null;
  const gapInput = (
    <FieldWithEnd
      end={
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
          )}
        >
          <PropertySelect
            aria-label='Gap mode'
            appearance='plain'
            className='w-4 shrink-0 [&>span]:sr-only'
            value={isMixed(gapMode) ? '' : gapMode}
            placeholder='Mixed'
            options={gapModeOptions}
            onChange={(value) =>
              setDistribution(value === 'auto' ? 'between' : 'packed')
            }
          />
        </PropertyDecisionBoundary>
      }
    >
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
        )}
      >
        <PropertyInput
          label={
            layout!.direction === 'vertical' ? (
              <AlignVerticalDistributeCenter size={12} />
            ) : (
              <AlignHorizontalDistributeCenter size={12} />
            )
          }
          ariaLabel='Gap'
          value={valueOrFallback<number>(layout!.gap, 0)}
          mixed={
            isMixed(gapMode) || (gapMode === 'fixed' && isMixed(layout!.gap))
          }
          displayValueOverride={autoGap ? 'Auto' : undefined}
          onChange={setGap}
          onSpecialTextCommit={(text) => {
            if (text.toLowerCase() !== 'auto') return false;
            setDistribution('between');
            return true;
          }}
          editBinding={gapEdit}
          precision={2}
          nodeId={firstId}
          target={{ kind: 'layout', field: 'gap' }}
          {...FIELD_WITH_END_INPUT}
        />
      </PropertyDecisionBoundary>
    </FieldWithEnd>
  );

  // At the end of the top right field of either set, so pressing it again takes
  // no aiming.
  const perSideToggle = (
    <PanelToggleButton
      onClick={() => setPerSidePadding((value) => !value)}
      label={perSidePadding ? 'Combined padding' : 'Per-side padding'}
      active={perSidePadding}
      tooltipSize='compact'
      icon={perSidePadding ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
    />
  );

  // Two equal columns: the alignment grid, as tall as the three rows beside it,
  // and the flow itself (direction, gap, how leftover space is shared).
  return (
    <Properties.Stack>
      <div className='grid min-w-0 grid-cols-2 items-start gap-2'>
        <div className='flex h-[calc(3*var(--spacing-control)+1rem)] min-w-0'>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.alignment.horizontal,
            )}
          >
            <AlignmentGrid
              horizontal={layout!.horizontalAlignment}
              vertical={layout!.verticalAlignment}
              direction={layout!.direction}
              autoSpacing={autoGap}
              onChange={setAlignment}
              onToggleAutoSpacing={toggleAutoSpacing}
            />
          </PropertyDecisionBoundary>
        </div>
        <Properties.Stack className='min-w-0'>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayout,
            )}
          >
            <SegmentedControl<FlexDirection>
              value={isMixed(layout!.direction) ? null : layout!.direction}
              onChange={(direction) => {
                if (layout!.direction !== direction) setDirection(direction);
              }}
              options={DIRECTIONS.map(({ value, title, Icon }) => ({
                value,
                tooltip: title,
                content: <Icon size={14} />,
              }))}
            />
          </PropertyDecisionBoundary>
          {gapInput}
          {rowGapInput}
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
            )}
          >
            <PropertySelect
              aria-label='Spacing'
              tooltip='Spacing'
              leadingIcon={<SpacingIcon size={12} aria-hidden='true' />}
              className='w-full min-w-0'
              value={distribution}
              placeholder={isMixed(layout!.distribution) ? 'Mixed' : 'Between'}
              options={DISTRIBUTION_OPTIONS}
              onChange={(value) => setDistribution(value as FlexDistribution)}
            />
          </PropertyDecisionBoundary>
        </Properties.Stack>
      </div>

      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.padding.top,
        )}
      >
        <PaddingPairInputs
          layout={layout!}
          onCommit={patchPadding}
          horizontalEdit={paddingHorizontalEdit}
          verticalEdit={paddingVerticalEdit}
          end={perSideToggle}
          sides={
            perSidePadding
              ? {
                  // Each label is a glyph, so the `ariaLabel` is the field's
                  // name, and what its Token binding reads out.
                  left: (
                    <PropertyInput
                      label={<PaddingLeftIcon />}
                      ariaLabel='Padding left'
                      value={valueOrFallback<number>(layout!.paddingLeft, 0)}
                      mixed={isMixed(layout!.paddingLeft)}
                      onChange={setPaddingLeft}
                      editBinding={paddingLeftEdit}
                      min={0}
                      nodeId={firstId}
                      target={{ kind: 'layout', field: 'paddingLeft' }}
                    />
                  ),
                  right: (
                    <PropertyInput
                      label={<PaddingRightIcon />}
                      ariaLabel='Padding right'
                      value={valueOrFallback<number>(layout!.paddingRight, 0)}
                      mixed={isMixed(layout!.paddingRight)}
                      onChange={setPaddingRight}
                      editBinding={paddingRightEdit}
                      min={0}
                      nodeId={firstId}
                      target={{ kind: 'layout', field: 'paddingRight' }}
                    />
                  ),
                  top: (
                    <PropertyInput
                      key='top'
                      label={<PaddingTopIcon />}
                      ariaLabel='Padding top'
                      value={valueOrFallback<number>(layout!.paddingTop, 0)}
                      mixed={isMixed(layout!.paddingTop)}
                      onChange={setPaddingTop}
                      editBinding={paddingTopEdit}
                      min={0}
                      nodeId={firstId}
                      target={{ kind: 'layout', field: 'paddingTop' }}
                      {...FIELD_WITH_END_INPUT}
                    />
                  ),
                  bottom: (
                    <PropertyInput
                      label={<PaddingBottomIcon />}
                      ariaLabel='Padding bottom'
                      value={valueOrFallback<number>(layout!.paddingBottom, 0)}
                      mixed={isMixed(layout!.paddingBottom)}
                      onChange={setPaddingBottom}
                      editBinding={paddingBottomEdit}
                      min={0}
                      nodeId={firstId}
                      target={{ kind: 'layout', field: 'paddingBottom' }}
                    />
                  ),
                }
              : undefined
          }
        />
      </PropertyDecisionBoundary>
    </Properties.Stack>
  );
}

/**
 * The rarely-changed auto layout settings, canvas stacking and inside-stroke
 * inclusion, as two pictured choices on one line, opened from the heading.
 */
function AutoLayoutSettings({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { hasAutoLayout, layout, setStacking, setStrokesIncludedInLayout } =
    useAutoLayout(selection.targets);
  if (!hasAutoLayout || !layout) return null;
  return (
    <div className='grid grid-cols-2 gap-2 pt-2'>
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.stacking,
        )}
      >
        <SegmentedControl<FlexStacking>
          ariaLabel='Canvas stacking'
          value={isMixed(layout!.stacking) ? null : layout!.stacking}
          onChange={setStacking}
          options={STACKING_OPTIONS.map(
            ({ value, label, description, Icon }) => ({
              value,
              ariaLabel: label,
              tooltipDescription: description,
              content: <Icon size={14} />,
            }),
          )}
        />
      </PropertyDecisionBoundary>
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.strokesIncludedInLayout,
        )}
      >
        <SegmentedControl<InsideStroke>
          ariaLabel='Inside stroke'
          value={
            isMixed(layout!.strokesIncludedInLayout)
              ? null
              : layout!.strokesIncludedInLayout
                ? 'included'
                : 'excluded'
          }
          onChange={(value) => setStrokesIncludedInLayout(value === 'included')}
          options={INSIDE_STROKE_OPTIONS.map(
            ({ value, label, description, Icon }) => ({
              value,
              ariaLabel: label,
              tooltipDescription: description,
              content: <Icon size={14} />,
            }),
          )}
        />
      </PropertyDecisionBoundary>
    </div>
  );
}
