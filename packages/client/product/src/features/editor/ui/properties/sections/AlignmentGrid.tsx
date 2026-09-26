import type { KeyboardEvent } from 'react';
import type { FlexAlignment, FlexDirection } from '@repo/engine/layout';
import { isMixed, type WithMixed } from '@/features/editor/core/utils/mixed';

type Position = 'start' | 'center' | 'end';
const POSITIONS: Position[] = ['start', 'center', 'end'];
const HORIZONTAL_LABELS = ['Left', 'Center', 'Right'] as const;
const VERTICAL_LABELS = ['Top', 'Center', 'Bottom'] as const;

const CROSS_ALIGN_CLASS: Record<Position, string> = {
  start: 'items-start',
  center: 'items-center',
  end: 'items-end',
};

/** Bars drawn the way the children sit: flush to `crossAlign` on the cross axis. */
function AlignmentMark({
  active,
  horizontalFlow,
  crossAlign,
  autoPart,
}: {
  active: boolean;
  horizontalFlow: boolean;
  crossAlign: Position;
  autoPart?: number;
}) {
  const color = active ? 'bg-foreground' : 'bg-foreground-muted';
  const lengths =
    autoPart === undefined ? [7, 12, 5] : [autoPart === 1 ? 7 : 12];

  return (
    <span className='flex size-full items-center justify-center'>
      {!active && (
        <span className='size-[4px] rounded-full bg-foreground-muted/45 group-hover:hidden' />
      )}
      <span
        className={`${active ? 'flex' : 'hidden group-hover:flex'} ${horizontalFlow ? 'h-[12px] flex-row' : 'w-[12px] flex-col'} ${CROSS_ALIGN_CLASS[crossAlign]} justify-center gap-[2px]`}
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
  onToggleAutoSpacing,
}: {
  horizontal: WithMixed<FlexAlignment>;
  vertical: WithMixed<FlexAlignment>;
  direction: WithMixed<FlexDirection>;
  autoSpacing?: boolean;
  onChange: (horizontal: FlexAlignment, vertical: FlexAlignment) => void;
  /** X while a cell is focused flips the gap between Fixed and Auto. */
  onToggleAutoSpacing?: () => void;
}) {
  const mixedDirection = isMixed(direction);
  const horizontalFlow = direction === 'horizontal';
  const autoChoices = autoSpacing && !mixedDirection;
  // Auto spacing hides the main axis; a cross-axis choice must not reset it.
  const mainAxis = horizontalFlow ? horizontal : vertical;
  const keptMainAxis: FlexAlignment = isMixed(mainAxis) ? 'start' : mainAxis;
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onToggleAutoSpacing || event.key.toLowerCase() !== 'x') return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    event.preventDefault();
    onToggleAutoSpacing();
  };
  return (
    <div
      role='group'
      aria-label={
        mixedDirection || isMixed(horizontal) || isMixed(vertical)
          ? 'Mixed alignment'
          : 'Alignment'
      }
      aria-keyshortcuts={onToggleAutoSpacing ? 'X' : undefined}
      onKeyDown={handleKeyDown}
      className='grid min-h-0 w-full flex-1 grid-cols-3 grid-rows-3 rounded-md gap-px'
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
                    horizontalFlow ? keptMainAxis : position,
                    horizontalFlow ? position : keptMainAxis,
                  )
                }
                className={`group grid cursor-pointer rounded-sm ${horizontalFlow ? 'col-span-3 grid-cols-3' : 'row-span-3 grid-rows-3'}`}
              >
                {POSITIONS.map((part, partIndex) => (
                  <AlignmentMark
                    key={part}
                    active={active}
                    horizontalFlow={horizontalFlow}
                    crossAlign={position}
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
                    crossAlign={horizontalFlow ? row : column}
                  />
                </button>
              );
            }),
          )}
    </div>
  );
}
