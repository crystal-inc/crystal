import type { Point } from '@repo/engine/geometry';
import type { SnapLine } from '@repo/engine/snapping';
import type { FlatChromeSnapLine } from './encodeChrome';

/**
 * Source relationships stay in the snap store for invalidation. The wire needs
 * only their visible union: paint each overlapping segment and contact once.
 * Scratch groups live for this projection only; no gesture state is retained.
 */
export function projectSnapLines(
  lines: readonly SnapLine[],
): FlatChromeSnapLine[] {
  const groups = new Map<string, SnapLine[]>();
  for (const line of lines) {
    const key = `${line.axis}:${line.value}`;
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  const result: FlatChromeSnapLine[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => Math.min(a.from, a.to) - Math.min(b.from, b.to));
    let segment: FlatChromeSnapLine | null = null;
    const contacts = new Map<number, Set<number>>();
    let segmentContacts: Point[] = [];
    for (const line of group) {
      const from = Math.min(line.from, line.to);
      const to = Math.max(line.from, line.to);
      if (!segment || from > segment.to) {
        segment = {
          axis: line.axis === 'x' ? 0 : 1,
          value: line.value,
          from,
          to,
          contacts: (segmentContacts = []),
        };
        result.push(segment);
        contacts.clear();
      } else {
        segment.to = Math.max(segment.to, to);
      }
      for (const point of line.contacts) {
        let ys = contacts.get(point.x);
        if (ys?.has(point.y)) continue;
        if (!ys) {
          ys = new Set();
          contacts.set(point.x, ys);
        }
        ys.add(point.y);
        segmentContacts.push(point);
      }
    }
  }
  return result;
}
