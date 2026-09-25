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
  autoSpacing = false,
  onChange,
}: {
  horizontal: WithMixed<FlexAlignment>;
  vertical: WithMixed<FlexAlignment>;
  direction: WithMixed<FlexDirection>;
  autoSpacing?: boolean;
  onChange: (horizontal: FlexAlignment, vertical: FlexAlignment) => void;
}) {
  const mixedDirection = isMixed(direction);
  // Match the Gap input and Spacing select: two h-7 controls plus gap-1.5.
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
          // Auto spacing owns the primary axis, leaving only three cross-axis
          // alignment choices (the same reduction Figma makes).
          const available =
            !autoSpacing ||
            (direction === 'horizontal' && column === 'center') ||
            (direction === 'vertical' && row === 'center');
          if (!available) return <span key={`${row}-${column}`} />;
          const active = autoSpacing
            ? direction === 'horizontal'
              ? vertical === row
              : horizontal === column
            : horizontal === column && vertical === row;
          return (
            <button
              key={`${row}-${column}`}
              type='button'
              aria-label={`${VERTICAL_LABELS[POSITIONS.indexOf(row)]} ${HORIZONTAL_LABELS[POSITIONS.indexOf(column)]} alignment`}
              aria-pressed={active}
              disabled={mixedDirection}
              onClick={() =>
                onChange(
                  autoSpacing && direction === 'horizontal' ? 'start' : column,
                  autoSpacing && direction === 'vertical' ? 'start' : row,
                )
              }
              className='group flex items-center justify-center rounded-sm transition-colors cursor-pointer hover:bg-foreground/10 disabled:cursor-not-allowed disabled:opacity-40'
            >
              <span
                className={`block rounded-full transition-all ${
                  active
                    ? 'size-[6px] bg-foreground'
                    : 'size-[4.5px] bg-foreground-muted/25 group-hover:bg-foreground-muted'
                }`}
              />
            </button>
          );
        }),
      )}
    </div>
  );
}
