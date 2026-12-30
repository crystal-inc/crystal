import {
  pinnedSelectionColorSlots,
  type SelectionColor,
  type SelectionColorOccurrence,
} from './collectSelectionColors';

/** What the document holds for an open row, under the row's own stop names. */
export interface StoredSelectionColor {
  readonly entry: SelectionColor;
  readonly paint: SelectionColor['paint'];
  readonly opacity: number;
}

/**
 * The color the document now holds in the slots of an open row, or `undefined`
 * while none of them can be told apart (a text run that merged with its
 * neighbour). Rows merge and split as colors change, so the row is found by its
 * slots and never by its color.
 */
export function storedSelectionColor(
  pinned: SelectionColor,
  colors: readonly SelectionColor[],
): StoredSelectionColor | undefined {
  const pinnedSlot = pinnedSelectionColorSlots(pinned);
  for (const entry of colors)
    for (const occurrence of entry.occurrences) {
      const original = pinnedSlot(occurrence);
      if (original)
        return {
          entry,
          paint: paintOfPinned(pinned, original, entry.paint, occurrence),
          opacity: entry.opacity,
        };
    }
  return undefined;
}

/** A row lends its first slot's stop identities; name them as `pinned` does. */
function paintOfPinned(
  pinned: SelectionColor,
  original: SelectionColorOccurrence,
  paint: SelectionColor['paint'],
  occurrence: SelectionColorOccurrence,
): SelectionColor['paint'] {
  if (paint.type === 'solid') return paint;
  const named = pinned.paint.type === 'solid' ? [] : pinned.paint.stops;
  return {
    ...paint,
    stops: paint.stops.map((stop, index) => {
      const id = occurrence.gradientStopIds?.[index] ?? stop.id;
      const known = original.gradientStopIds?.indexOf(id) ?? -1;
      return { ...stop, id: named[known]?.id ?? id };
    }),
  };
}
