import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from '@tanstack/react-virtual';
import { useCallback, useMemo, useState } from 'react';
import { fontFamilyWithFallback } from '@repo/renderer';
import { HOVER_INTENT_MS, useHoverIntent } from '@repo/shared/react';
import { Check } from '@repo/ui-kit/icons';
import {
  FIELD_MENU_ROW_CLASS_NAME,
  fieldMenuRowHeight,
  MENU_LABEL_CLASS_NAME,
  MenuRow,
} from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { FontEntry } from '@/features/editor/core/fonts/fontList';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';

/** `MENU_LABEL_CLASS_NAME`: a 16px line between 6px and 4px. */
const LABEL_HEIGHT = 26;
const ROW_GAP = 1;
const OVERSCAN = 6;

export interface FontGroup {
  readonly value: string;
  readonly label: string;
  readonly fonts: readonly FontEntry[];
}

interface FontListProps {
  readonly groups: readonly FontGroup[];
  /** The family in effect; null while the selection holds several. */
  readonly selected: string | null;
  /** What the menu comes out of: its rows are as tall. */
  readonly field: HTMLElement;
  readonly onPick: (family: string) => void;
}

/**
 * The families under their categories, each in its own face. Only the rows in
 * view are mounted: the catalog holds thousands of families, and the browser
 * looks a font up for every name it lays out.
 */
export function FontList({ groups, selected, field, onPick }: FontListProps) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [rowHeight] = useState(() => fieldMenuRowHeight(field));

  const rows = useMemo(() => {
    let position = 0;
    return groups.flatMap((group) => [
      { group, font: null, position },
      ...group.fonts.map((font) => ({ group, font, position: ++position })),
    ]);
  }, [groups]);
  const familyCount = rows.at(-1)?.position ?? 0;

  // The heights belong to the rows, so the keys, which the virtualizer
  // measures by, change with them.
  const getItemKey = useCallback(
    (index: number) => {
      const { group, font } = rows[index]!;
      return font?.family ?? `label:${group.value}`;
    },
    [rows],
  );
  // A focused family stays mounted when the list scrolls away from it.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const index = rows.findIndex(
        ({ font }) => font !== null && font.family === focused,
      );
      return index < 0 || indexes.includes(index)
        ? indexes
        : [...indexes, index].sort((a, b) => a - b);
    },
    [focused, rows],
  );
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual keeps mutable state the compiler cannot memoize.
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport,
    estimateSize: (index) => (rows[index]!.font ? rowHeight : LABEL_HEIGHT),
    getItemKey,
    gap: ROW_GAP,
    overscan: OVERSCAN,
    rangeExtractor,
  });
  const inView = virtual
    .getVirtualItems()
    .map(({ index, key, start }) => ({ ...rows[index]!, key, start }));

  return (
    <div
      ref={setViewport}
      className='max-h-72 min-h-0 overflow-y-auto'
      onFocus={(event) => {
        const option = event.target.closest<HTMLElement>('[data-family]');
        setFocused(option?.dataset.family ?? null);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(null);
      }}
    >
      <div className='relative' style={{ height: virtual.getTotalSize() }}>
        {groups.map((group) => {
          const mounted = inView.filter((row) => row.group === group);
          if (mounted.length === 0) return null;
          return (
            <div key={group.value} role='group' aria-label={group.label}>
              {mounted.map(({ font, key, position, start }) => (
                <div
                  key={key}
                  className='absolute inset-x-0 top-0'
                  style={{ transform: `translateY(${start}px)` }}
                >
                  {font ? (
                    <FontOption
                      family={font.family}
                      selected={font.family === selected}
                      position={position}
                      count={familyCount}
                      onClick={() => onPick(font.family)}
                    />
                  ) : (
                    <div
                      aria-hidden='true'
                      className={cn(MENU_LABEL_CLASS_NAME, 'px-1')}
                    >
                      {group.label}
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FontOption({
  family,
  selected,
  position,
  count,
  onClick,
}: {
  family: string;
  selected: boolean;
  position: number;
  count: number;
  onClick: () => void;
}) {
  // Hover-preload: settle on a row → fetch + register the font binary so
  // click → canvas render is instant. One call covers BOTH canvas
  // (harfbuzzjs) and DOM (`document.fonts`) because `registerFont` inside the
  // loader handles both registries. `useHoverIntent` handles the intent
  // delay, cancellation, the focus mirror for keyboard nav, and unmount
  // cleanup. Manifest-unknown families resolve as a no-op; the `.catch`
  // swallows fetch errors so a CDN 404 doesn't surface as an unhandled
  // rejection (the loader marks the slot 'failed' so hovers don't retry).
  const hoverBindings = useHoverIntent(() => {
    getSharedFontLoader()
      .ensureFontLoaded(family, 400, false)
      .catch(() => {});
  }, HOVER_INTENT_MS);

  return (
    <MenuRow
      role='option'
      data-family={family}
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={count}
      className={FIELD_MENU_ROW_CLASS_NAME}
      onClick={onClick}
      {...hoverBindings}
      trailing={selected ? <Check size={12} strokeWidth={1.75} /> : undefined}
    >
      <OverflowFadeText style={{ fontFamily: fontFamilyWithFallback(family) }}>
        {family}
      </OverflowFadeText>
    </MenuRow>
  );
}
