import type {
  SelectionColor,
  SelectionColorOccurrence,
} from './collectSelectionColors';

/** Resolve a pinned row's stop identity after its stops are moved or removed. */
export function selectionColorStopId(
  entry: SelectionColor,
  occurrence: SelectionColorOccurrence,
  stopId: string,
): string {
  const index =
    entry.paint.type === 'solid'
      ? -1
      : entry.paint.stops.findIndex((stop) => stop.id === stopId);
  return occurrence.gradientStopIds?.[index] ?? stopId;
}
