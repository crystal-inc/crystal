import { useState, type ComponentType } from 'react';
import { PropertyInput } from '../inputs';
import { PaddingPairInputs } from '../inputs/PaddingPairInputs';
import { PropertyModeButton } from '../components/PropertyModeButton';
import { useAutoLayout } from '../hooks/useAutoLayout';
import {
  type FlexAlignment,
  type FlexCounterAxisMode,
  type FlexDistribution,
} from '@repo/engine/layout';
import { Select, type SelectOption } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Columns3,
  LinkCornersIcon,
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
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import { NoLayoutIcon } from './icons/NoLayoutIcon';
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
  { value: 'packed', label: 'Packed' },
  { value: 'between', label: 'Space between' },
  { value: 'around', label: 'Space around' },
  { value: 'evenly', label: 'Space evenly' },
];

const COUNTER_DISTRIBUTION_OPTIONS: SelectOption[] = [
  { value: 'auto', label: 'Packed rows' },
  { value: 'space-between', label: 'Space between rows' },
];

const STROKE_LAYOUT_OPTIONS: SelectOption[] = [
  { value: 'included', label: 'Included' },
  { value: 'excluded', label: 'Excluded' },
];

const STACKING_OPTIONS: SelectOption[] = [
  { value: 'last-on-top', label: 'Last on top' },
  { value: 'first-on-top', label: 'First on top' },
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

  return (
    <Properties.Field
      gutter={
        showWrap ? (
          <ToolIconButton
            icon={<WrapText size={12} />}
            active={wrapActive}
            showIndicator={false}
            aria-label='Wrap'
            aria-pressed={isMixed(layout!.wrap) ? 'mixed' : wrapActive}
            title={wrapActive ? 'Disable wrap' : 'Enable wrap'}
            className='h-5 w-5 rounded-md'
            onClick={() => setWrap(isMixed(layout!.wrap) || !layout!.wrap)}
          />
        ) : undefined
      }
    >
      <SegmentedControl<ModeOption>
        value={currentMode}
        onChange={handleModeClick}
        options={MODE_BUTTONS.map(({ value, title, Icon }) => ({
          value,
          title,
          content: <Icon size={14} />,
        }))}
      />
    </Properties.Field>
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
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const {
    hasAutoLayout,
    layout,
    setAlignment,
    setDistribution,
    setGap,
    gapEdit,
    setStrokesIncludedInLayout,
    setStacking,
    patchPadding,
    paddingHorizontalEdit,
    paddingVerticalEdit,
    setCounterAxisMode,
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

  const distribution: string = isMixed(layout!.distribution)
    ? '__mixed__'
    : layout!.distribution;
  const strokesIncluded: string = isMixed(layout!.strokesIncludedInLayout)
    ? '__mixed__'
    : layout!.strokesIncludedInLayout
      ? 'included'
      : 'excluded';
  const stacking: string = isMixed(layout!.stacking)
    ? '__mixed__'
    : layout!.stacking;
  const horizontalAlignment = valueOrFallback<FlexAlignment>(
    layout!.horizontalAlignment,
    'start',
  );
  const baselineActive = layout!.verticalAlignment === 'baseline';
  const advancedButton = (
    <PropertyModeButton
      icon={<Settings2 size={12} />}
      active={advancedOpen}
      onClick={() => setAdvancedOpen((open) => !open)}
      title={
        advancedOpen
          ? 'Hide advanced auto layout options'
          : 'Show advanced auto layout options'
      }
    />
  );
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
            mixed={isMixed(layout!.gap)}
            onChange={setGap}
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
        <Select
          aria-label='Distribution'
          appearance='plain'
          className={`${hasConstraintsGutter ? 'w-6' : 'w-4'} shrink-0 [&>span]:sr-only`}
          menuMinWidth={128}
          value={distribution}
          placeholder={isMixed(layout!.distribution) ? 'Mixed' : undefined}
          options={DISTRIBUTION_OPTIONS}
          onChange={(value) => setDistribution(value as FlexDistribution)}
        />
      </PropertyDecisionBoundary>
    </InputRow>
  );

  return (
    <Properties.Stack gap='2'>
      <Properties.Field
        className='!items-start'
        gutter={
          hasConstraintsGutter ? (
            <Properties.Stack gap='1'>
              <span aria-hidden='true' className='invisible text-label'>
                Gap
              </span>
              {advancedButton}
            </Properties.Stack>
          ) : undefined
        }
      >
        <div className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'>
          <Properties.Stack gap='1' className='min-w-0 pr-2'>
            <span className='text-label text-foreground-muted'>Alignment</span>
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayoutLeaf.alignment.horizontal,
              )}
            >
              <AlignmentGrid
                horizontal={layout!.horizontalAlignment}
                vertical={layout!.verticalAlignment}
                direction={layout!.direction}
                onChange={setAlignment}
              />
            </PropertyDecisionBoundary>
          </Properties.Stack>
          <Properties.Stack gap='1' className='min-w-0 pl-2'>
            <span className='text-label text-foreground-muted'>Gap</span>
            {hasConstraintsGutter ? (
              gapInput
            ) : (
              <div className='grid grid-cols-3'>
                <div className='col-span-2 min-w-0'>{gapInput}</div>
                <div className='flex items-center justify-center'>
                  {advancedButton}
                </div>
              </div>
            )}
          </Properties.Stack>
        </div>
      </Properties.Field>

      <Properties.Stack gap='1.5'>
        <span className='text-section-label font-medium text-foreground-secondary'>
          Padding
        </span>
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.padding.top,
          )}
        >
          <Properties.Field
            className='!items-stretch'
            gutter={
              <div className='flex h-full flex-col justify-between'>
                <PropertyModeButton
                  onClick={() => setPerSidePadding((value) => !value)}
                  title={
                    perSidePadding ? 'Combined padding' : 'Per-side padding'
                  }
                  active={perSidePadding}
                  icon={
                    perSidePadding ? <LinkCornersIcon /> : <UnlinkCornersIcon />
                  }
                />
              </div>
            }
          >
            <Properties.Stack gap='1.5'>
              <PaddingPairInputs
                layout={layout!}
                onCommit={patchPadding}
                horizontalEdit={paddingHorizontalEdit}
                verticalEdit={paddingVerticalEdit}
              />
              {perSidePadding && (
                <Properties.Grid className='gap-1.5'>
                  {/* Each label is a glyph, so without an `ariaLabel` the field has
                    no accessible name and its Token-binding readout falls back to
                    the internal key — `layout:paddingTop` where a designer says
                    "Padding top". Same gap the whole-layer opacity had. */}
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
                </Properties.Grid>
              )}
            </Properties.Stack>
          </Properties.Field>
        </PropertyDecisionBoundary>
      </Properties.Stack>

      {advancedOpen && (
        <>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.strokesIncludedInLayout,
            )}
          >
            <Properties.Field>
              <Properties.Row label='Inside stroke'>
                <Select
                  aria-label='Inside stroke'
                  className='min-w-0 flex-1'
                  value={strokesIncluded}
                  placeholder={
                    isMixed(layout!.strokesIncludedInLayout)
                      ? 'Mixed'
                      : undefined
                  }
                  options={STROKE_LAYOUT_OPTIONS}
                  onChange={(value) =>
                    setStrokesIncludedInLayout(value === 'included')
                  }
                />
              </Properties.Row>
            </Properties.Field>
          </PropertyDecisionBoundary>

          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.stacking,
            )}
          >
            <Properties.Field>
              <Properties.Row label='Canvas stacking'>
                <Select
                  aria-label='Canvas stacking'
                  className='min-w-0 flex-1'
                  value={stacking}
                  placeholder={isMixed(layout!.stacking) ? 'Mixed' : undefined}
                  options={STACKING_OPTIONS}
                  onChange={(value) =>
                    setStacking(
                      value === 'first-on-top' ? 'first-on-top' : 'last-on-top',
                    )
                  }
                />
              </Properties.Row>
            </Properties.Field>
          </PropertyDecisionBoundary>

          {layout!.direction === 'horizontal' && (
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayoutLeaf.alignment.vertical,
              )}
            >
              <Properties.Field>
                <Properties.Row label='Text baseline'>
                  <Toggle
                    aria-label='Text baseline alignment'
                    checked={baselineActive}
                    mixed={isMixed(layout!.verticalAlignment)}
                    disabled={isMixed(layout!.horizontalAlignment)}
                    onChange={(checked) =>
                      setAlignment(
                        horizontalAlignment,
                        checked ? 'baseline' : 'start',
                      )
                    }
                  />
                </Properties.Row>
              </Properties.Field>
            </PropertyDecisionBoundary>
          )}

          {layout!.hasCounterAxis && (
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.mode,
              )}
            >
              <Properties.Field>
                <Properties.Row label='Row spacing'>
                  <Select
                    aria-label='Row distribution'
                    className='min-w-0 flex-1'
                    value={
                      isMixed(layout!.counterAxisMode)
                        ? '__mixed__'
                        : layout!.counterAxisMode
                    }
                    placeholder={
                      isMixed(layout!.counterAxisMode) ? 'Mixed' : undefined
                    }
                    options={COUNTER_DISTRIBUTION_OPTIONS}
                    onChange={(value) =>
                      setCounterAxisMode(value as FlexCounterAxisMode)
                    }
                  />
                </Properties.Row>
              </Properties.Field>
            </PropertyDecisionBoundary>
          )}
        </>
      )}
    </Properties.Stack>
  );
}
