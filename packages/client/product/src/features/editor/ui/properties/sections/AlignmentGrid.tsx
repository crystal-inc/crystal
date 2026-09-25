import type { FlexAlignment, FlexDirection } from '@repo/engine/layout';
import { isMixed, type WithMixed } from '@/features/editor/core/utils/mixed';

type Position = 'start' | 'center' | 'end';
const POSITIONS: Position[] = ['start', 'center', 'end'];
const HORIZONTAL_LABELS = ['Left', 'Center', 'Right'] as const;
const VERTICAL_LABELS = ['Top', 'Center', 'Bottom'] as const;

function AlignmentMark({
  active,
  horizontalFlow,
  autoPart,
}: {
  active: boolean;
  horizontalFlow: boolean;
  autoPart?: number;
}) {
  const color = active ? 'bg-foreground' : 'bg-foreground-muted';
  const lengths =
    autoPart === undefined ? [7, 12, 7] : [autoPart === 1 ? 7 : 12];

  return (
    <span className='flex size-full items-center justify-center'>
      {!active && (
        <span className='size-[4px] rounded-full bg-foreground-muted/45 group-hover:hidden' />
      )}
      <span
        className={`${active ? 'flex' : 'hidden group-hover:flex'} ${horizontalFlow ? 'flex-row' : 'flex-col'} items-center justify-center gap-[2px]`}
      >
        {lengths.map((length, index) => (
          <span
            key={index}
            className={`${color} rounded-full ${horizontalFlow ? 'w-[2.5px]' : 'h-[2.5px]'}`}
            style={horizontalFlow ? { height: length } : { width: length }}
          />
        ))}
      </span>
    </span>
  );
}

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
  const horizontalFlow = direction === 'horizontal';
  const autoChoices = autoSpacing && !mixedDirection;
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
      {autoChoices
        ? POSITIONS.map((position, index) => {
            // Auto spacing controls the primary axis. Each row or column is
            // one cross-axis choice, while all nine locations remain visible.
            const active = horizontalFlow
              ? vertical === position
              : horizontal === position;
            return (
              <button
                key={position}
                type='button'
                aria-label={`${horizontalFlow ? VERTICAL_LABELS[index] : HORIZONTAL_LABELS[index]} alignment`}
                aria-pressed={active}
                onClick={() =>
                  onChange(
                    horizontalFlow ? 'start' : position,
                    horizontalFlow ? position : 'start',
                  )
                }
                className={`group grid cursor-pointer rounded-sm ${horizontalFlow ? 'col-span-3 grid-cols-3' : 'row-span-3 grid-rows-3'}`}
              >
                {POSITIONS.map((part, partIndex) => (
                  <AlignmentMark
                    key={part}
                    active={active}
                    horizontalFlow={horizontalFlow}
                    autoPart={partIndex}
                  />
                ))}
              </button>
            );
          })
        : POSITIONS.flatMap((row) =>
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
                  className='group flex cursor-pointer items-center justify-center rounded-sm disabled:cursor-not-allowed disabled:opacity-40'
                >
                  <AlignmentMark
                    active={active}
                    horizontalFlow={horizontalFlow}
                  />
                </button>
              );
            }),
          )}
    </div>
  );
}
