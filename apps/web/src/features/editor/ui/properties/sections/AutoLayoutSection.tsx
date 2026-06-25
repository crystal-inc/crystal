import { useState, type ComponentType } from 'react';
import {
  Rows3,
  Columns3,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  type LucideProps,
} from 'lucide-react';
import { PropertyInput } from '../inputs';
import { PaddingShorthandInput } from '../inputs/PaddingShorthandInput';
import { useAutoLayout } from '../hooks/useAutoLayout';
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

type ModeOption = 'none' | 'vertical' | 'horizontal';

/** Both Lucide icons and our custom SVGs accept `LucideProps` (size/color/…). */
type ModeIcon = ComponentType<LucideProps>;

const MODE_BUTTONS: {
  value: ModeOption;
  title: string;
  Icon: ModeIcon;
}[] = [
  { value: 'none',       title: 'No layout',         Icon: NoLayoutIcon },
  { value: 'vertical',   title: 'Vertical layout',   Icon: Rows3 },
  { value: 'horizontal', title: 'Horizontal layout', Icon: Columns3 },
];

export function AutoLayoutModeSelector({ ids }: { ids: readonly string[] }) {
  const { hasAutoLayout, layout, addAutoLayout, removeAutoLayout, setMode } =
    useAutoLayout(ids);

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

export function AutoLayoutDetails({ ids }: { ids: readonly string[] }) {
  const [perSidePadding, setPerSidePadding] = useState(false);
  const {
    hasAutoLayout,
    layout,
    setPrimaryAxisAlign,
    setGap,
    patchLayout,
    setPaddingTop,
    setPaddingRight,
    setPaddingBottom,
    setPaddingLeft,
  } = useAutoLayout(ids);

  const firstId = ids.length === 1 ? ids[0] : undefined;

  if (!hasAutoLayout) return null;

  const isSpaceBetween = layout!.primaryAxisAlign === 'space-between';
  const SpaceBetweenIcon =
    layout!.mode === 'horizontal'
      ? AlignHorizontalSpaceBetween
      : AlignVerticalSpaceBetween;

  return (
    <PropertyStack gap='2'>
      {/* Alignment grid (left) + right column stack: Gap, space-between, padding shorthand */}
      <div className='flex gap-1'>
        <AlignmentGrid
          primary={layout!.primaryAxisAlign}
          cross={layout!.crossAxisAlign}
          mode={layout!.mode}
          onChange={(p, c) => patchLayout({ primaryAxisAlign: p, crossAxisAlign: c })}
        />
        <div className='flex-1 flex flex-col gap-0.5'>
          <PropertyInput label='Gap' value={layout!.gap} onChange={setGap} min={0} nodeId={firstId} target={{ kind: 'layout', field: 'gap' }} />
          <button
            type='button'
            onClick={() => setPrimaryAxisAlign(isSpaceBetween ? 'min' : 'space-between')}
            className={`flex items-center justify-center h-7 rounded-md transition-colors cursor-pointer ${
              isSpaceBetween ? 'bg-accent text-white' : 'text-foreground-muted hover:text-foreground'
            }`}
            style={
              isSpaceBetween
                ? undefined
                : { background: 'var(--panel-input-bg)' }
            }
            title='Space between — distribute items evenly'
          >
            <SpaceBetweenIcon size={13} />
          </button>
          <div className='flex items-stretch gap-0.5'>
            <div className='flex-1'>
              <PaddingShorthandInput layout={layout!} onCommit={patchLayout} />
            </div>
            <button
              type='button'
              onClick={() => setPerSidePadding((v) => !v)}
              title={perSidePadding ? 'Combined padding' : 'Per-side padding'}
              className='flex items-center justify-center w-7 h-7 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0'
            >
              {perSidePadding ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
            </button>
          </div>
        </div>
      </div>

      {perSidePadding && (
        <Properties.Grid>
          <PropertyInput label={<PaddingTopIcon />}    value={layout!.paddingTop}    onChange={setPaddingTop}    min={0} nodeId={firstId} target={{ kind: 'layout', field: 'paddingTop' }} />
          <PropertyInput label={<PaddingRightIcon />}  value={layout!.paddingRight}  onChange={setPaddingRight}  min={0} nodeId={firstId} target={{ kind: 'layout', field: 'paddingRight' }} />
          <PropertyInput label={<PaddingBottomIcon />} value={layout!.paddingBottom} onChange={setPaddingBottom} min={0} nodeId={firstId} target={{ kind: 'layout', field: 'paddingBottom' }} />
          <PropertyInput label={<PaddingLeftIcon />}   value={layout!.paddingLeft}   onChange={setPaddingLeft}   min={0} nodeId={firstId} target={{ kind: 'layout', field: 'paddingLeft' }} />
        </Properties.Grid>
      )}
    </PropertyStack>
  );
}
