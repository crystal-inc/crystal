import { describe, expect, it } from 'vitest';
import {
  stripDropIndex,
  stripOffsets,
  type StripSlot,
} from '../../../src/list/drag/core/stripReorder';

/** Three slots on a row with a 6px gap; the middle one has 8px side margins. */
const SLOTS: readonly StripSlot[] = [
  { id: 'a', left: 0, width: 100, marginLeft: 0, marginRight: 0 },
  { id: 'b', left: 114, width: 120, marginLeft: 8, marginRight: 8 },
  { id: 'c', left: 248, width: 80, marginLeft: 0, marginRight: 0 },
];
const GAP = 6;

const offsets = (order: readonly string[]) =>
  Object.fromEntries(stripOffsets(SLOTS, GAP, order));

describe('stripOffsets', () => {
  it('leaves every slot in place for the current order', () => {
    expect(offsets(['a', 'b', 'c'])).toEqual({ a: 0, b: 0, c: 0 });
  });

  it('moves each slot to where the new order lays it out', () => {
    // c (80) + gap first, then a, then b with its own margins.
    expect(offsets(['c', 'a', 'b'])).toEqual({ c: -248, a: 86, b: 86 });
  });

  it('closes the gap a slot left in the row', () => {
    // Without b, c follows a directly: 100 + 6.
    expect(offsets(['a', 'c'])).toEqual({ a: 0, c: -142 });
  });
});

describe('stripDropIndex', () => {
  it('drops before the first slot whose centre the dragged centre has not passed', () => {
    // a dragged right so its centre (50 + dx) passes b's centre (174).
    expect(stripDropIndex(SLOTS, 'a', 0)).toBe(0);
    expect(stripDropIndex(SLOTS, 'a', 130)).toBe(1);
    expect(stripDropIndex(SLOTS, 'a', 400)).toBe(2);
  });

  it('counts only the other slots', () => {
    expect(stripDropIndex(SLOTS, 'c', 248)).toBe(2);
    expect(stripDropIndex(SLOTS, 'c', -40)).toBe(0);
  });
});
