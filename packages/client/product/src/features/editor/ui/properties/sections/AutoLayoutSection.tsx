import { Tooltip } from '@repo/ui-kit/overlays';
import { useState, type ComponentType } from 'react';
import { PropertyInput } from '../inputs';
import { PaddingPairInputs } from '../inputs/PaddingPairInputs';
import { PanelToggleButton } from '../components/PanelToggleButton';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { autoLayoutCreationAvailability } from '@/features/editor/core/operations/autoLayoutSelectionAction';
import { type FlexDistribution, type FlexStacking } from '@repo/engine/layout';
import { type SelectOption } from '@repo/ui-kit/inputs/Select';
import { PropertySelect } from '../components/PropertySelect';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Columns3,
  LinkCornersIcon,
  MoveHorizontal,
  MoveVertical,
  PaddingTopIcon,
  PaddingRightIcon,
  PaddingBottomIcon,
  PaddingLeftIcon,
  Rows3,
  Settings2,
  UnlinkCornersIcon,
  WrapText,
  type IconProps,
} from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import { NoLayoutIcon } from './icons/NoLayoutIcon';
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

type ModeOption = 'none' | 'vertical' | 'horizontal';

/** Both shared icons and our custom SVGs accept `IconProps` (size/color/…). */
type ModeIcon = ComponentType<IconProps>;

const MODE_BUTTONS: {
  value: ModeOption;
  title: string;
  Icon: ModeIcon;
}[] = [
  { value: 'none', title: 'No layout', Icon: NoLayoutIcon },
  { value: 'vertical', title: 'Vertical layout', Icon: Rows3 },
  { value: 'horizontal', title: 'Horizontal layout', Icon: Columns3 },
];

/** Primary-axis distribution options. Labels follow CSS/Figma terminology,
 * while values stay in the renderer's compact current Flex vocabulary. */
const DISTRIBUTION_OPTIONS: SelectOption[] = [
  { value: 'between', label: 'Between' },
  { value: 'around', label: 'Around' },
  { value: 'evenly', label: 'Evenly' },
];

/** Figma's "Canvas stacking": which end of the flow paints on top. */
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

/** Figma's "Inside stroke": whether Inside strokes count as layout insets. */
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

export function AutoLayoutModeSelector({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    hasAutoLayout,
    hasNoAutoLayout,
    layout,
    addAutoLayout,
    removeAutoLayout,
    setDirection,
    setWrap,
  } = useAutoLayout(selection.targets);

  // A selection spanning layout and non-layout containers has no common legal
  // add/remove operation: either choice would silently destroy one subgroup.
  if (!hasAutoLayout && !hasNoAutoLayout) return null;

  const currentMode: ModeOption | null = !hasAutoLayout
    ? 'none'
    : isMixed(layout!.direction)
      ? null
      : layout!.direction === 'horizontal'
        ? 'horizontal'
        : 'vertical';

  const handleModeClick = (m: ModeOption) => {
    if (m === 'none') {
      if (hasAutoLayout) removeAutoLayout();
      return;
    }
    if (!hasAutoLayout) {
      addAutoLayout(m);
      return;
    }
    if (isMixed(layout!.direction) || layout!.direction !== m) setDirection(m);
  };

  const showWrap = hasAutoLayout && layout!.direction === 'horizontal';
  const wrapActive = showWrap
    ? valueOrFallback<boolean>(layout!.wrap, false)
    : false;

  const modeAvailability = selection.property(
    PROPERTY_TARGET.children.flexLayout,
  );
  return (
    <PropertyDecisionBoundary
      availability={
        !hasAutoLayout && !modeAvailability.decision.enabled
          ? autoLayoutCreationAvailability(selection.targets)
          : modeAvailability
      }
    >
      <Properties.Field
        gutter={
          showWrap ? (
            <Tooltip
              label={wrapActive ? 'Disable wrap' : 'Enable wrap'}
              size='compact'
            >
              <ToolIconButton
                icon={<WrapText size={12} />}
                active={wrapActive}
                showIndicator={false}
                aria-label='Wrap'
                aria-pressed={isMixed(layout!.wrap) ? 'mixed' : wrapActive}
                className={cn(
                  'h-5 w-5 rounded-md',
                  wrapActive && PANEL_TOGGLE_ACTIVE_CLASS,
                )}
                onClick={() => setWrap(isMixed(layout!.wrap) || !layout!.wrap)}
              />
            </Tooltip>
          ) : undefined
        }
      >
        <SegmentedControl<ModeOption>
          value={currentMode}
          onChange={handleModeClick}
          options={MODE_BUTTONS.map(({ value, title, Icon }) => ({
            value,
            tooltip: title,
            content: <Icon size={14} />,
          }))}
        />
      </Properties.Field>
    </PropertyDecisionBoundary>
  );
}

export function AutoLayoutDetails({
  selection,
  hasConstraintsGutter = false,
}: {
  selection: PropertyPanelSelection;
  hasConstraintsGutter?: boolean;
}) {
  const [perSidePadding, setPerSidePadding] = useState(false);
  const {
    hasAutoLayout,
    layout,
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
  // Figma's X in the alignment box: same write as the Gap mode select.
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
    <InputRow
      className={
        hasConstraintsGutter ? 'min-w-0 gap-0' : 'min-w-0 gap-0 !px-1.5'
      }
    >
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.gap,
        )}
      >
        <div className='min-w-0 flex-1'>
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
            variant='inline'
            className='min-w-0 gap-0 !px-0'
          />
        </div>
      </PropertyDecisionBoundary>
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.mode,
        )}
      >
        <PropertySelect
          aria-label='Row gap mode'
          appearance='plain'
          className='w-4 shrink-0 [&>span]:sr-only'
          menuMinWidth={104}
          value={isMixed(rowGapMode) ? '' : rowGapMode}
          placeholder='Mixed'
          options={rowGapModeOptions}
          onChange={(value) =>
            setCounterAxisMode(value === 'auto' ? 'space-between' : 'auto')
          }
        />
      </PropertyDecisionBoundary>
    </InputRow>
  ) : null;
  const gapInput = (
    <InputRow
      className={
        hasConstraintsGutter ? 'min-w-0 gap-0' : 'min-w-0 gap-0 !px-1.5'
      }
    >
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
        )}
      >
        <div className='min-w-0 flex-1'>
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
            variant='inline'
            className='min-w-0 gap-0 !px-0'
          />
        </div>
      </PropertyDecisionBoundary>
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
        )}
      >
        <PropertySelect
          aria-label='Gap mode'
          appearance='plain'
          className='w-4 shrink-0 [&>span]:sr-only'
          menuMinWidth={104}
          value={isMixed(gapMode) ? '' : gapMode}
          placeholder='Mixed'
          options={gapModeOptions}
          onChange={(value) =>
            setDistribution(value === 'auto' ? 'between' : 'packed')
          }
        />
      </PropertyDecisionBoundary>
    </InputRow>
  );

  // The alignment block ends with the same 12px the size row leaves above the
  // mode selector (stack gap + its top padding).
  return (
    <Properties.Stack gap='3'>
      <Properties.Field className='!items-start'>
        <div className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'>
          <Properties.Stack gap='1' className='min-w-0 pr-2'>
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
            {/* The row gap must not stretch the grid: reserve its 34px row. */}
            {rowGapInput && (
              <div aria-hidden='true' className='h-[1.875rem] shrink-0' />
            )}
          </Properties.Stack>
          <Properties.Stack gap='1' className='min-w-0 pl-2'>
            <Properties.Stack gap='1.5'>
              {gapInput}
              {rowGapInput}
            </Properties.Stack>
            <Properties.Stack gap='1.5'>
              <PropertyDecisionBoundary
                availability={selection.property(
                  PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
                )}
              >
                <PropertySelect
                  aria-label='Spacing'
                  tooltip='Spacing'
                  leadingIcon={
                    <SpacingIcon
                      size={12}
                      aria-hidden='true'
                      className='text-foreground-muted'
                    />
                  }
                  className='w-full min-w-0'
                  menuMinWidth={128}
                  value={distribution}
                  placeholder={
                    isMixed(layout!.distribution) ? 'Mixed' : 'Between'
                  }
                  options={DISTRIBUTION_OPTIONS}
                  onChange={(value) =>
                    setDistribution(value as FlexDistribution)
                  }
                />
              </PropertyDecisionBoundary>
            </Properties.Stack>
          </Properties.Stack>
        </div>
      </Properties.Field>

      <Properties.Stack gap='1.5'>
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.padding.top,
          )}
        >
          <Properties.Field
            className='!items-stretch'
            gutter={
              <div className='flex h-full flex-col justify-between'>
                {/* As tall as a padding row, so the 20px toggle sits on its
                    centre — the constraints toggle's shape and place. */}
                <div className='flex h-control items-center'>
                  <PanelToggleButton
                    onClick={() => setPerSidePadding((value) => !value)}
                    label={
                      perSidePadding ? 'Combined padding' : 'Per-side padding'
                    }
                    active={perSidePadding}
                    icon={
                      perSidePadding ? (
                        <LinkCornersIcon />
                      ) : (
                        <UnlinkCornersIcon />
                      )
                    }
                  />
                </div>
              </div>
            }
          >
            {perSidePadding ? (
              <div className='grid min-w-0 grid-cols-2 gap-1.5'>
                <Properties.Stack gap='1.5'>
                  {/* Each label is a glyph, so without an `ariaLabel` the field has
                    no accessible name and its Token-binding readout falls back to
                    the internal key — `layout:paddingTop` where a designer says
                    "Padding top". Same gap the whole-layer opacity had. */}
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
                </Properties.Stack>
                <Properties.Stack gap='1.5'>
                  <PropertyInput
                    label={<PaddingTopIcon />}
                    ariaLabel='Padding top'
                    mixed={isMixed(layout!.paddingTop)}
                    value={valueOrFallback<number>(layout!.paddingTop, 0)}
                    onChange={setPaddingTop}
                    editBinding={paddingTopEdit}
                    min={0}
                    nodeId={firstId}
                    target={{ kind: 'layout', field: 'paddingTop' }}
                  />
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
                </Properties.Stack>
              </div>
            ) : (
              <PaddingPairInputs
                layout={layout!}
                onCommit={patchPadding}
                horizontalEdit={paddingHorizontalEdit}
                verticalEdit={paddingVerticalEdit}
              />
            )}
          </Properties.Field>
        </PropertyDecisionBoundary>
      </Properties.Stack>
    </Properties.Stack>
  );
}

/** The header toggle that opens {@link AutoLayoutSettings}. */
export function AutoLayoutSettingsToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Tooltip label='Auto layout settings' size='compact'>
      <ToolIconButton
        icon={<Settings2 size={12} />}
        active={open}
        showIndicator={false}
        aria-label='Auto layout settings'
        aria-pressed={open}
        className={cn('h-5 w-5 rounded-md', open && PANEL_TOGGLE_ACTIVE_CLASS)}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      />
    </Tooltip>
  );
}

/**
 * The rarely-changed auto layout settings — canvas stacking and inside-stroke
 * inclusion — as two pictured choices on one line, opened from the Layout
 * section header.
 */
export function AutoLayoutSettings({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { hasAutoLayout, layout, setStacking, setStrokesIncludedInLayout } =
    useAutoLayout(selection.targets);
  if (!hasAutoLayout || !layout) return null;
  return (
    <Properties.Field>
      <div className='grid grid-cols-2 gap-1.5'>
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
            onChange={(value) =>
              setStrokesIncludedInLayout(value === 'included')
            }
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
    </Properties.Field>
  );
}
