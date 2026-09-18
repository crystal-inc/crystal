import type { FlexAlignment, FlexDirection } from '@repo/engine/layout';
import { isMixed, type WithMixed } from '@/features/editor/core/utils/mixed';

type Position = 'start' | 'center' | 'end';
const POSITIONS: Position[] = ['start', 'center', 'end'];
const HORIZONTAL_LABELS = ['Left', 'Center', 'Right'] as const;
const VERTICAL_LABELS = ['Top', 'Center', 'Bottom'] as const;

/** Nine-point editor for the current physical alignment pair. */
export function AlignmentGrid({
  horizontal,
  vertical,
  direction,
  onChange,
}: {
  horizontal: WithMixed<FlexAlignment>;
  vertical: WithMixed<FlexAlignment>;
  direction: WithMixed<FlexDirection>;
  onChange: (horizontal: FlexAlignment, vertical: FlexAlignment) => void;
}) {
  const mixedDirection = isMixed(direction);
  const isBaseline = vertical === 'baseline';
  return (
    <div className='flex flex-col gap-0.5 shrink-0'>
      <div
        role='group'
        aria-label={
          mixedDirection || isMixed(horizontal) || isMixed(vertical)
            ? 'Mixed alignment'
            : 'Alignment'
        }
        className='grid grid-cols-3 grid-rows-3 rounded-md gap-px shrink-0'
        style={{
          background: 'var(--panel-input-bg)',
          width: 96,
          height: 88,
          padding: 3,
        }}
      >
        {POSITIONS.map((row) =>
          POSITIONS.map((column) => {
            const active = horizontal === column && vertical === row;
            return (
              <button
                key={`${row}-${column}`}
                type='button'
                aria-label={`${VERTICAL_LABELS[POSITIONS.indexOf(row)]} ${HORIZONTAL_LABELS[POSITIONS.indexOf(column)]} alignment`}
                aria-pressed={active}
                disabled={mixedDirection}
                onClick={() => onChange(column, row)}
                className='group flex items-center justify-center rounded-sm transition-colors cursor-pointer hover:bg-foreground/10 disabled:cursor-not-allowed disabled:opacity-40'
              >
                <span
                  className={`block rounded-full transition-all ${
                    active
                      ? 'w-[7px] h-[7px] bg-primary'
                      : 'w-[5px] h-[5px] bg-foreground-muted/25 group-hover:bg-foreground-muted'
                  }`}
                />
              </button>
            );
          }),
        )}
      </div>
      {direction === 'horizontal' && (
        <button
          type='button'
          aria-label='Baseline'
          aria-pressed={isBaseline}
          disabled={isMixed(horizontal)}
          title='Align on text baseline'
          onClick={() => {
            if (!isMixed(horizontal)) onChange(horizontal, 'baseline');
          }}
          className={`flex items-center justify-center rounded-md text-caption leading-none transition-colors cursor-pointer ${
            isBaseline
              ? 'bg-primary text-primary-foreground'
              : 'text-foreground-muted hover:text-foreground hover:bg-foreground/10'
          }`}
          style={{
            width: 96,
            height: 18,
            background: isBaseline ? undefined : 'var(--panel-input-bg)',
          }}
        >
          Baseline
        </button>
      )}
    </div>
  );
}
