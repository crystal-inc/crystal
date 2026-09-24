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
  // Two h-7 property inputs with the standard gap-1.5 between them.
  return (
    <div
      role='group'
      aria-label={
        mixedDirection || isMixed(horizontal) || isMixed(vertical)
          ? 'Mixed alignment'
          : 'Alignment'
      }
      className='grid h-[3.875rem] w-full grid-cols-3 grid-rows-3 rounded-md gap-px shrink-0'
      style={{
        background: 'var(--panel-input-bg)',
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
                    ? 'w-[7px] h-[7px] bg-foreground'
                    : 'w-[5px] h-[5px] bg-foreground-muted/25 group-hover:bg-foreground-muted'
                }`}
              />
            </button>
          );
        }),
      )}
    </div>
  );
}
