import { useState, type ComponentType } from 'react';
import { Rows3, Columns3, type IconProps } from '@repo/ui-kit/icons';
import { PropertyInput } from '../inputs';
import { PaddingShorthandInput } from '../inputs/PaddingShorthandInput';
import { useAutoLayout } from '../hooks/useAutoLayout';
import {
  type FlexCounterAxisMode,
  type FlexDistribution,
} from '@repo/engine/layout';
import { Select, type SelectOption } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import {
  LinkCornersIcon,
  UnlinkCornersIcon,
  PaddingTopIcon,
  PaddingRightIcon,
  PaddingBottomIcon,
  PaddingLeftIcon,
} from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import { NoLayoutIcon } from './icons/NoLayoutIcon';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import {
  MIXED,
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';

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

  return (
    <SegmentedControl<ModeOption>
      value={currentMode}
      onChange={handleModeClick}
      options={MODE_BUTTONS.map(({ value, title, Icon }) => ({
        value,
        title,
        content: <Icon size={14} />,
      }))}
    />
  );
}

export function AutoLayoutDetails({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const [perSidePadding, setPerSidePadding] = useState(false);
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
    setWrap,
    setCounterAxisSpacing,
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

  return (
    <PropertyStack gap='2'>
      {/* Alignment grid (left) + right column stack: Gap, space-between, padding shorthand */}
      <div className='flex gap-1'>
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
        <div className='flex-1 flex flex-col gap-0.5'>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
            )}
          >
            <Properties.Field>
              <PropertyInput
                label='Gap'
                value={valueOrFallback<number>(layout!.gap, 0)}
                mixed={isMixed(layout!.gap)}
                onChange={setGap}
                editBinding={gapEdit}
                precision={2}
                nodeId={firstId}
                target={{ kind: 'layout', field: 'gap' }}
              />
            </Properties.Field>
          </PropertyDecisionBoundary>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.distribution.mode,
            )}
          >
            <Properties.Field>
              <Select
                aria-label='Distribution'
                className='w-full'
                value={distribution}
                placeholder={
                  isMixed(layout!.distribution) ? 'Mixed' : undefined
                }
                options={DISTRIBUTION_OPTIONS}
                onChange={(v) => setDistribution(v as FlexDistribution)}
              />
            </Properties.Field>
          </PropertyDecisionBoundary>
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.padding.top,
            )}
          >
            <Properties.Field
              gutter={
                <button
                  type='button'
                  onClick={() => setPerSidePadding((v) => !v)}
                  title={
                    perSidePadding ? 'Combined padding' : 'Per-side padding'
                  }
                  className='flex items-center justify-center w-7 h-7 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0'
                >
                  {perSidePadding ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
                </button>
              }
            >
              <PaddingShorthandInput layout={layout!} onCommit={patchPadding} />
            </Properties.Field>
          </PropertyDecisionBoundary>
        </div>
      </div>

      {perSidePadding && (
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.padding.top,
          )}
        >
          <Properties.Field>
            <Properties.Grid>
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
          </Properties.Field>
        </PropertyDecisionBoundary>
      )}
      <PropertyDecisionBoundary
        availability={selection.property(
          PROPERTY_TARGET.children.flexLayoutLeaf.strokesIncludedInLayout,
        )}
      >
        <Properties.Field>
          <Properties.Row label='Include inside stroke'>
            <Toggle
              aria-label='Include inside stroke in layout'
              checked={valueOrFallback<boolean>(
                layout!.strokesIncludedInLayout,
                false,
              )}
              mixed={isMixed(layout!.strokesIncludedInLayout)}
              onChange={setStrokesIncludedInLayout}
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
          <Properties.Row label='First child on top'>
            <Toggle
              aria-label='First child on top'
              checked={
                valueOrFallback(layout!.stacking, 'last-on-top') ===
                'first-on-top'
              }
              mixed={isMixed(layout!.stacking)}
              onChange={(checked) =>
                setStacking(checked ? 'first-on-top' : 'last-on-top')
              }
            />
          </Properties.Row>
        </Properties.Field>
      </PropertyDecisionBoundary>
      {(layout!.direction === 'horizontal' || isMixed(layout!.direction)) && (
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.flexLayoutLeaf.wrap,
          )}
        >
          <Properties.Field>
            <Properties.Row label='Wrap'>
              <Toggle
                aria-label='Wrap'
                checked={valueOrFallback<boolean>(layout!.wrap, false)}
                mixed={isMixed(layout!.wrap)}
                disabled={isMixed(layout!.direction)}
                onChange={setWrap}
              />
            </Properties.Row>
          </Properties.Field>
        </PropertyDecisionBoundary>
      )}
      {layout!.hasCounterAxis && (
        <Properties.Field>
          <Properties.Grid>
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.gap,
              )}
            >
              <CounterGapInput
                value={layout!.counterAxisSpacing}
                linkedGap={layout!.counterAxisLinkedGap}
                onCommit={setCounterAxisSpacing}
              />
            </PropertyDecisionBoundary>
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayoutLeaf.counterAxis.mode,
              )}
            >
              <Select
                aria-label='Row distribution'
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
            </PropertyDecisionBoundary>
          </Properties.Grid>
        </Properties.Field>
      )}
    </PropertyStack>
  );
}

function CounterGapInput({
  value,
  linkedGap,
  onCommit,
}: {
  value: WithMixed<number | undefined>;
  linkedGap: WithMixed<number>;
  onCommit: (value: number | undefined) => void;
}) {
  const mixed = isMixed(value);
  const { bindings } = useDraftEditor<
    WithMixed<number | undefined>,
    number | undefined
  >({
    external: value,
    format: (next) =>
      next === MIXED || next === undefined ? '' : String(next),
    parse: (input) => {
      const draft = input.trim();
      if (draft === '') return { ok: true, value: undefined };
      const parsed = Number(draft);
      return Number.isFinite(parsed)
        ? { ok: true, value: parsed }
        : { ok: false, error: 'Enter a number' };
    },
    onCommit,
  });

  return (
    <InputRow>
      <span className='shrink-0 text-label text-foreground-muted'>Row gap</span>
      <input
        {...bindings}
        aria-label='Row gap'
        placeholder={mixed || isMixed(linkedGap) ? 'Mixed' : String(linkedGap)}
        inputMode='decimal'
        className='min-w-0 flex-1 border-none bg-transparent text-right text-label tabular-nums text-foreground outline-none'
      />
    </InputRow>
  );
}
