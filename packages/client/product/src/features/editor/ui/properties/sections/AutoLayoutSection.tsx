import { useState, type ComponentType } from 'react';
import { Rows3, Columns3, type IconProps } from '@repo/ui-kit/icons';
import { PropertyInput } from '../inputs';
import { PaddingShorthandInput } from '../inputs/PaddingShorthandInput';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { isDistributedAlign, type PrimaryAxisAlign } from '@repo/engine/layout';
import { Select, type SelectOption } from '@repo/ui-kit/inputs/Select';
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
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import { NoLayoutIcon } from './icons/NoLayoutIcon';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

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

/** Primary-axis distribution options. `'packed'` covers all the positional
 *  modes (min/center/max) — those are chosen via the alignment grid, so
 *  selecting it just leaves distribution mode. The three `space-*` values map
 *  1:1 to `PrimaryAxisAlign`. */
const DISTRIBUTION_OPTIONS: SelectOption[] = [
  { value: 'packed', label: 'Packed' },
  { value: 'space-between', label: 'Space between' },
  { value: 'space-around', label: 'Space around' },
  { value: 'space-evenly', label: 'Space evenly' },
];

export function AutoLayoutModeSelector({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { hasAutoLayout, layout, addAutoLayout, removeAutoLayout, setMode } =
    useAutoLayout(selection.targets);

  const currentMode: ModeOption = !hasAutoLayout
    ? 'none'
    : layout!.mode === 'horizontal'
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
    if (layout!.mode !== m) setMode(m);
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
    setPrimaryAxisAlign,
    setGap,
    gapEdit,
    patchLayout,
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

  const distribution: string = isDistributedAlign(layout!.primaryAxisAlign)
    ? layout!.primaryAxisAlign
    : 'packed';

  return (
    <PropertyStack gap='2'>
      {/* Alignment grid (left) + right column stack: Gap, space-between, padding shorthand */}
      <div className='flex gap-1'>
        <AlignmentGrid
          primary={layout!.primaryAxisAlign}
          cross={layout!.crossAxisAlign}
          mode={layout!.mode}
          onChange={(p, c) =>
            patchLayout({ primaryAxisAlign: p, crossAxisAlign: c })
          }
        />
        <div className='flex-1 flex flex-col gap-0.5'>
          <Properties.Field>
            <PropertyInput
              label='Gap'
              value={layout!.gap}
              onChange={setGap}
              editBinding={gapEdit}
              min={0}
              nodeId={firstId}
              target={{ kind: 'layout', field: 'gap' }}
            />
          </Properties.Field>
          <Properties.Field>
            <Select
              aria-label='Distribution'
              className='w-full'
              value={distribution}
              options={DISTRIBUTION_OPTIONS}
              onChange={(v) =>
                setPrimaryAxisAlign(
                  v === 'packed' ? 'min' : (v as PrimaryAxisAlign),
                )
              }
            />
          </Properties.Field>
          <Properties.Field
            gutter={
              <button
                type='button'
                onClick={() => setPerSidePadding((v) => !v)}
                title={perSidePadding ? 'Combined padding' : 'Per-side padding'}
                className='flex items-center justify-center w-7 h-7 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0'
              >
                {perSidePadding ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
              </button>
            }
          >
            <PaddingShorthandInput layout={layout!} onCommit={patchLayout} />
          </Properties.Field>
        </div>
      </div>

      {perSidePadding && (
        <Properties.Field>
          <Properties.Grid>
            {/* Each label is a glyph, so without an `ariaLabel` the field has
                no accessible name and its Token-binding readout falls back to
                the internal key — `layout:paddingTop` where a designer says
                "Padding top". Same gap the whole-layer opacity had. */}
            <PropertyInput
              label={<PaddingTopIcon />}
              ariaLabel='Padding top'
              value={layout!.paddingTop}
              onChange={setPaddingTop}
              editBinding={paddingTopEdit}
              min={0}
              nodeId={firstId}
              target={{ kind: 'layout', field: 'paddingTop' }}
            />
            <PropertyInput
              label={<PaddingRightIcon />}
              ariaLabel='Padding right'
              value={layout!.paddingRight}
              onChange={setPaddingRight}
              editBinding={paddingRightEdit}
              min={0}
              nodeId={firstId}
              target={{ kind: 'layout', field: 'paddingRight' }}
            />
            <PropertyInput
              label={<PaddingBottomIcon />}
              ariaLabel='Padding bottom'
              value={layout!.paddingBottom}
              onChange={setPaddingBottom}
              editBinding={paddingBottomEdit}
              min={0}
              nodeId={firstId}
              target={{ kind: 'layout', field: 'paddingBottom' }}
            />
            <PropertyInput
              label={<PaddingLeftIcon />}
              ariaLabel='Padding left'
              value={layout!.paddingLeft}
              onChange={setPaddingLeft}
              editBinding={paddingLeftEdit}
              min={0}
              nodeId={firstId}
              target={{ kind: 'layout', field: 'paddingLeft' }}
            />
          </Properties.Grid>
        </Properties.Field>
      )}
    </PropertyStack>
  );
}
