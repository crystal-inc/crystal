import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react';
import type { SelectionColor } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';

const CONTROL_HEIGHT = 28;
const ROW_GAP = 4;
const OVERSCAN = 4;
const ROWS_UNTIL_MEASURED = 12;
const estimateSize = () => CONTROL_HEIGHT;

interface SelectionColorRowsProps {
  readonly colors: readonly SelectionColor[];
  readonly pinnedIndex: number | null;
  readonly children: (entry: SelectionColor, index: number) => ReactNode;
}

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
  const windowed = viewport !== null && colors.length > ROWS_UNTIL_MEASURED;
  const getScrollElement = useCallback(() => viewport, [viewport]);
  // Keep the picker anchor and the focused form control mounted when the user
  // scrolls. The JSX key also keeps the anchor when colors regroup in an edit.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = new Set(defaultRangeExtractor(range));
      for (const index of [pinnedIndex, focusedIndex])
        if (index !== null && index < colors.length) indexes.add(index);
      return [...indexes].sort((a, b) => a - b);
    },
    [colors.length, focusedIndex, pinnedIndex],
  );
  // The slot height is fixed, so its measurement belongs to the index.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual keeps mutable state the compiler cannot memoize.
  const virtual = useVirtualizer({
    count: colors.length,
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

  const rows = windowed
    ? virtual.getVirtualItems()
    : (list ? colors : colors.slice(0, ROWS_UNTIL_MEASURED)).map(
        (_, index) => ({
          index,
          start: 0,
        }),
      );
  return (
    <div
      ref={setList}
      className={windowed ? 'relative' : 'flex flex-col gap-1'}
      style={{ height: windowed ? virtual.getTotalSize() : undefined }}
      onFocusCapture={(event) => {
        const row = event.target.closest<HTMLElement>(
          '[data-selection-color-index]',
        );
        if (row) setFocusedIndex(Number(row.dataset.selectionColorIndex));
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocusedIndex(null);
      }}
    >
      {rows.map((row) => (
        <div
          key={colors[row.index]!.key}
          data-selection-color-index={row.index}
          className={windowed ? 'absolute inset-x-0 top-0' : undefined}
          style={
            windowed
              ? { transform: `translateY(${row.start - scrollMargin}px)` }
              : undefined
          }
        >
          {children(colors[row.index]!, row.index)}
        </div>
      ))}
    </div>
  );
}
