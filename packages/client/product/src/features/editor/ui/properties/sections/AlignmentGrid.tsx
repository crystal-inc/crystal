import type { KeyboardEvent } from 'react';
import { isInputOwnedEvent } from '@repo/shared';
import type { FlexAlignment, FlexDirection } from '@repo/engine/layout';
import { isMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import { isKey } from '@/shared/utils/keyboard';

type Position = 'start' | 'center' | 'end';
const POSITIONS: Position[] = ['start', 'center', 'end'];
const HORIZONTAL_LABELS = ['Left', 'Center', 'Right'] as const;
const VERTICAL_LABELS = ['Top', 'Center', 'Bottom'] as const;
const GRID_KEYS = [
  'arrowleft',
  'arrowright',
  'arrowup',
  'arrowdown',
  'w',
  'a',
  's',
  'd',
  'x',
] as const;

/**
 * The cell a navigation key moves to, as an index into the grid's cells in
 * reading order. Arrows step one cell and stop at the edge; W/A/S/D jump to
 * the top row, left column, bottom row and right column. A fixed gap shows a
 * 3×3 grid; with Auto only the cross axis remains, as one column or one row.
 */
function alignmentGridDestination(
  key: string,
  index: number,
  columns: number,
  cellCount: number,
): number | undefined {
  const row = Math.floor(index / columns);
  const column = index % columns;
  const lastRow = cellCount / columns - 1;
  switch (key) {
    case 'arrowleft':
      return column > 0 ? index - 1 : index;
    case 'arrowright':
      return column < columns - 1 ? index + 1 : index;
    case 'arrowup':
      return row > 0 ? index - columns : index;
    case 'arrowdown':
      return row < lastRow ? index + columns : index;
    case 'a':
      return index - column;
    case 'd':
      return index - column + columns - 1;
    case 'w':
      return column;
    case 's':
      return lastRow * columns + column;
    default:
      return undefined;
  }
}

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
  // Plain keys only: a modifier means another shortcut (Cmd/Ctrl+D, Shift+A,
  // Shift+S) and must reach it untouched, and an IME composition or an editor
  // that already took the key owns it.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      isInputOwnedEvent(event.nativeEvent)
    )
      return;
    const cells = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = cells.findIndex((cell) => cell === event.target);
    if (index < 0) return;
    // Matched like the editor's own shortcuts, so on a non-Latin layout the
    // physical W/A/S/D/X keys stay grid keys instead of reaching a tool.
    const key = GRID_KEYS.find((name) => isKey(event.nativeEvent, name));
    if (key === undefined) return;
    if (onToggleAutoSpacing && key === 'x') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onToggleAutoSpacing();
      return;
    }
    const next = alignmentGridDestination(
      key,
      index,
      autoChoices && horizontalFlow ? 1 : 3,
      cells.length,
    );
    if (next === undefined) return;
    // The grid owns the key: canvas nudges and single-letter tools must not
    // also act on it.
    event.preventDefault();
    event.stopPropagation();
    if (next !== index) cells[next]?.click();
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
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  onChange(
                    horizontalFlow ? keptMainAxis : position,
                    horizontalFlow ? position : keptMainAxis,
                  );
                }}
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
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    onChange(column, row);
                  }}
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
