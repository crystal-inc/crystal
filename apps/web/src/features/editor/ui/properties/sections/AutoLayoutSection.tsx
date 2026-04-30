import { type ComponentType } from 'react';
import {
  Rows3,
  Columns3,
  Grid2x2,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  type LucideProps,
} from 'lucide-react';
import { PropertyInput } from '../inputs';
import { PaddingShorthandInput } from '../inputs/PaddingShorthandInput';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { AlignmentGrid } from './AlignmentGrid';
import { NoLayoutIcon } from './icons/NoLayoutIcon';

type ModeOption = 'none' | 'vertical' | 'horizontal' | 'wrap';

/** Both Lucide icons and our custom SVGs accept `LucideProps` (size/color/…). */
type ModeIcon = ComponentType<LucideProps>;

const MODE_BUTTONS: {
  value: ModeOption;
  title: string;
  Icon: ModeIcon;
  disabled?: boolean;
}[] = [
  { value: 'none',       title: 'No layout',          Icon: NoLayoutIcon },
  { value: 'vertical',   title: 'Vertical layout',    Icon: Rows3 },
  { value: 'horizontal', title: 'Horizontal layout',  Icon: Columns3 },
  { value: 'wrap',       title: 'Wrap (coming soon)', Icon: Grid2x2, disabled: true },
];

export function AutoLayoutSection({ nodeId }: { nodeId: string }) {
  const {
    hasAutoLayout,
    layout,
    addAutoLayout,
    removeAutoLayout,
    setMode,
    setPrimaryAxisAlign,
    setGap,
    patchLayout,
    setPaddingTop,
    setPaddingRight,
    setPaddingBottom,
    setPaddingLeft,
  } = useAutoLayout(nodeId);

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
    if (m === 'wrap') return;
    if (!hasAutoLayout) {
      addAutoLayout(m);
      return;
    }
    if (layout!.mode !== m) setMode(m);
  };

  const isSpaceBetween = layout?.primaryAxisAlign === 'space-between';
  const SpaceBetweenIcon =
    layout?.mode === 'horizontal'
      ? AlignHorizontalSpaceBetween
      : AlignVerticalSpaceBetween;

  return (
    <Properties.Section label='Layout'>
      {/* Mode selector — single segmented pill with all 4 layout types */}
      <div
        className='flex gap-px rounded-md p-0.5'
        style={{ background: 'var(--panel-input-bg)' }}
      >
        {MODE_BUTTONS.map(({ value, title, Icon, disabled }) => {
          const active = currentMode === value;
          return (
            <button
              key={value}
              type='button'
              onClick={() => handleModeClick(value)}
              disabled={disabled}
              title={title}
              className={`flex flex-1 items-center justify-center h-6 rounded transition-colors ${
                active
                  ? 'bg-accent text-white'
                  : disabled
                    ? 'text-foreground-muted/40 cursor-not-allowed'
                    : 'text-foreground-muted hover:text-foreground cursor-pointer'
              }`}
            >
              <Icon size={14} />
            </button>
          );
        })}
      </div>

      {hasAutoLayout && (
        <>
          {/* Alignment grid + gap (with space-between toggle) */}
          <div className='flex gap-2 py-1'>
            <AlignmentGrid
              primary={layout!.primaryAxisAlign}
              cross={layout!.crossAxisAlign}
              mode={layout!.mode}
              onChange={(p, c) =>
                patchLayout({ primaryAxisAlign: p, crossAxisAlign: c })
              }
            />
            <div className='flex-1 flex flex-col justify-around'>
              <PropertyInput
                label='Gap'
                value={layout!.gap}
                onChange={setGap}
                min={0}
              />
              <button
                type='button'
                onClick={() =>
                  setPrimaryAxisAlign(isSpaceBetween ? 'min' : 'space-between')
                }
                className={`flex items-center justify-center h-7 rounded-md transition-colors cursor-pointer text-[11px] gap-1.5 ${
                  isSpaceBetween
                    ? 'bg-accent text-white'
                    : 'text-foreground-muted hover:text-foreground'
                }`}
                style={
                  isSpaceBetween
                    ? undefined
                    : {
                        background: 'var(--panel-input-bg)',
                        border: '0.5px solid rgba(0,0,0,0.03)',
                      }
                }
                title='Space between — distribute items evenly'
              >
                <SpaceBetweenIcon size={13} />
                <span>Auto</span>
              </button>
            </div>
          </div>

          {/* Padding — combined shorthand (1/2/3/4 values) above per-side. */}
          <PaddingShorthandInput layout={layout!} onCommit={patchLayout} />
          <Properties.Grid>
            <PropertyInput
              label='T'
              value={layout!.paddingTop}
              onChange={setPaddingTop}
              min={0}
            />
            <PropertyInput
              label='R'
              value={layout!.paddingRight}
              onChange={setPaddingRight}
              min={0}
            />
            <PropertyInput
              label='B'
              value={layout!.paddingBottom}
              onChange={setPaddingBottom}
              min={0}
            />
            <PropertyInput
              label='L'
              value={layout!.paddingLeft}
              onChange={setPaddingLeft}
              min={0}
            />
          </Properties.Grid>
        </>
      )}
    </Properties.Section>
  );
}

