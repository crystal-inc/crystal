import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import type { SelectionColor } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';

const CONTROL_HEIGHT = 24;
const ROW_GAP = 8;
const COLUMNS = 2;
const OVERSCAN = 4;
const COLORS_UNTIL_MEASURED = 12;
const estimateSize = () => CONTROL_HEIGHT;
const rowOf = (index: number) => Math.floor(index / COLUMNS);

interface SelectionColorRowsProps {
  readonly colors: readonly SelectionColor[];
  readonly pinnedIndex: number | null;
  readonly children: (entry: SelectionColor, index: number) => ReactNode;
}

/** The colors, two to a row; a long list mounts only the rows in view. */
export function SelectionColorRows({
  colors,
  pinnedIndex,
  children,
}: SelectionColorRowsProps) {
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const viewport =
    list?.closest<HTMLElement>('[data-properties-scroll]') ?? null;
  const windowed = viewport !== null && colors.length > COLORS_UNTIL_MEASURED;
  const getScrollElement = useCallback(() => viewport, [viewport]);
  // Keep the picker anchor and the focused form control mounted when the user
  // scrolls. The JSX key also keeps the anchor when colors regroup in an edit.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = new Set(defaultRangeExtractor(range));
      for (const index of [pinnedIndex, focusedIndex])
        if (index !== null && index < colors.length) indexes.add(rowOf(index));
      return [...indexes].sort((a, b) => a - b);
    },
    [colors.length, focusedIndex, pinnedIndex],
  );
  // The slot height is fixed, so its measurement belongs to the index.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual keeps mutable state the compiler cannot memoize.
  const virtual = useVirtualizer({
    count: Math.ceil(colors.length / COLUMNS),
    enabled: windowed,
    getScrollElement,
    estimateSize,
    gap: ROW_GAP,
    overscan: OVERSCAN,
    rangeExtractor,
    scrollMargin,
  });
  useLayoutEffect(() => {
    if (!windowed || !list || !viewport) return;
    const measure = () =>
      setScrollMargin(
        list.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top +
          viewport.scrollTop -
          viewport.clientTop,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(list.closest('[data-properties-panel]') ?? list);
    return () => observer.disconnect();
  }, [list, viewport, windowed]);

  const cells = windowed
    ? virtual
        .getVirtualItems()
        .flatMap(({ index: row, start }) =>
          Array.from(
            { length: Math.min(COLUMNS, colors.length - row * COLUMNS) },
            (_, column) => ({ index: row * COLUMNS + column, start }),
          ),
        )
    : (list ? colors : colors.slice(0, COLORS_UNTIL_MEASURED)).map(
        (_, index) => ({ index, start: 0 }),
      );
  return (
    <div
      ref={setList}
      className={windowed ? 'relative' : 'grid grid-cols-2 gap-2'}
      style={{ height: windowed ? virtual.getTotalSize() : undefined }}
      onFocusCapture={(event) => {
        const cell = event.target.closest<HTMLElement>(
          '[data-selection-color-index]',
        );
        if (cell) setFocusedIndex(Number(cell.dataset.selectionColorIndex));
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocusedIndex(null);
      }}
    >
      {cells.map(({ index, start }) => (
        <div
          key={colors[index]!.key}
          data-selection-color-index={index}
          className={cn(
            'min-w-0',
            windowed && 'absolute top-0 w-[calc(50%-4px)]',
            windowed && (index % COLUMNS === 0 ? 'left-0' : 'right-0'),
          )}
          style={
            windowed
              ? { transform: `translateY(${start - scrollMargin}px)` }
              : undefined
          }
        >
          {children(colors[index]!, index)}
        </div>
      ))}
    </div>
  );
}
