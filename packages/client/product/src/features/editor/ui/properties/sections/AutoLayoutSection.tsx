import { useState, type ComponentType } from 'react';
import { PropertyInput } from '../inputs';
import { PaddingPairInputs } from '../inputs/PaddingPairInputs';
import { PropertyModeButton } from '../components/PropertyModeButton';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { type FlexDistribution } from '@repo/engine/layout';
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
  UnlinkCornersIcon,
  WrapText,
  type IconProps,
} from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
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
  { value: 'between', label: 'Between' },
  { value: 'around', label: 'Around' },
  { value: 'evenly', label: 'Evenly' },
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
  const {
    hasAutoLayout,
    layout,
    setAlignment,
    setDistribution,
    setGap,
    gapEdit,
    setCounterAxisSpacing,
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
            mixed={isMixed(rowGap)}
            onChange={setCounterAxisSpacing}
            editBinding={counterAxisGapEdit}
            precision={2}
            nodeId={firstId}
            target={{ kind: 'layout', field: 'counterAxisSpacing' }}
            variant='inline'
            className='min-w-0 gap-0 !px-0'
          />
        </div>
      </PropertyDecisionBoundary>
      <span aria-hidden='true' className='w-4 shrink-0' />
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
        <Select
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

  return (
    <Properties.Stack gap='2'>
      <Properties.Field className='!items-start'>
        <div className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'>
          <Properties.Stack gap='1' className='min-w-0 pr-2'>
            <Properties.Label>Alignment</Properties.Label>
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
            <Properties.Label>Gap</Properties.Label>
            <Properties.Stack gap='1.5'>
              {gapInput}
              {rowGapInput}
            </Properties.Stack>
            <Properties.Label className='mt-1'>Spacing</Properties.Label>
            <Properties.Stack gap='1.5'>
              <PropertyDecisionBoundary
                availability={selection.property(
                  PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
                )}
              >
                <Select
                  aria-label='Spacing'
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
        <Properties.Label>Padding</Properties.Label>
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
