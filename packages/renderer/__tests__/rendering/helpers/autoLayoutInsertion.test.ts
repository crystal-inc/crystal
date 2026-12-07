import { describe, expect, it } from 'vitest';
import {
  autoLayoutSlotBefore,
  classifyAutoLayoutLines,
  resolveAutoLayoutInsertionSlot,
  resolveAutoLayoutStructuralIndex,
} from '../../../src/rendering/helpers/autoLayoutInsertion';

const item = (id: string, x: number, y: number, width = 60, height = 40) => ({
  id,
  x,
  y,
  width,
  height,
});

describe('wrapped Auto Layout insertion policy', () => {
  const wrapped = [
    item('a', 10, 10),
    item('b', 80, 10),
    item('c', 10, 60),
    item('d', 80, 60),
  ];

  it('uses the visual rows and midpoints, or the flat order when wrapping is disabled', () => {
    // The same structural index represents two different visible row edges.
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 140, 20, 'horizontal', true),
    ).toEqual({ index: 2, line: 0 });
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, 70, 'horizontal', true),
    ).toEqual({ index: 2, line: 1 });
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 75, 70, 'horizontal', true).index,
    ).toBe(3);
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 140, 70, 'horizontal', true)
        .index,
    ).toBe(4);

    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, -20, 'horizontal', true)
        .index,
    ).toBe(0);
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, 56, 'horizontal', true).index,
    ).toBe(2);
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, 200, 'horizontal', true)
        .index,
    ).toBe(2);

    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 75, 200, 'horizontal', false)
        .index,
    ).toBe(1);
  });

  it('splits equal-x rows and recovers when the supplied line counts are stale', () => {
    const onePerRow = [
      item('a', 10, 10),
      item('b', 10, 60),
      item('c', 10, 110),
    ];

    expect(
      resolveAutoLayoutInsertionSlot(onePerRow, 20, 70, 'horizontal', true)
        .index,
    ).toBe(1);
    expect(
      resolveAutoLayoutInsertionSlot(onePerRow, 20, 120, 'horizontal', true)
        .index,
    ).toBe(2);

    expect(
      classifyAutoLayoutLines(
        onePerRow.slice(0, 2),
        'horizontal',
        true,
        [3],
      ),
    ).toHaveLength(2);
  });

  it('uses vertical midpoints for an unwrapped vertical layout', () => {
    expect(
      resolveAutoLayoutInsertionSlot(
        [item('a', 10, 10), item('b', 10, 60)],
        500,
        55,
        'vertical',
        false,
      ).index,
    ).toBe(1);
  });
});

describe('slot before a placed item', () => {
  const lines = classifyAutoLayoutLines(
    [item('a', 10, 10), item('b', 80, 10), item('c', 10, 60)],
    'horizontal',
    true,
  );

  it("sits on the item's own line, so a Wrap row start is not the row above's end", () => {
    expect(autoLayoutSlotBefore(lines, 2)).toEqual({ index: 2, line: 1 });
    expect(autoLayoutSlotBefore(lines, 1)).toEqual({ index: 1, line: 0 });
    expect(autoLayoutSlotBefore(lines, 3)).toEqual({ index: 3, line: 1 });
  });

});

describe('Auto Layout structural insertion index', () => {
  const structural = [
    'absolute-before',
    'flow-a',
    'hidden-between',
    'flow-b',
    'absolute-after',
  ];
  const flow = ['flow-a', 'flow-b'];

  it('maps before, between and after flow slots and appends when there are no flow children', () => {
    expect(resolveAutoLayoutStructuralIndex(structural, flow, 0)).toBe(1);
    expect(resolveAutoLayoutStructuralIndex(structural, flow, 1)).toBe(3);
    expect(resolveAutoLayoutStructuralIndex(structural, flow, 2)).toBe(4);
    expect(resolveAutoLayoutStructuralIndex(structural, [], 0)).toBe(structural.length);
  });

  it('keeps a queued slot among surviving flow children when siblings are removed or reparented', () => {
    const shown = ['a', 'b', 'c', 'd'];
    const current = ['absolute-1', 'a', 'd', 'absolute-2'];
    expect(resolveAutoLayoutStructuralIndex(current, shown, 1)).toBe(2);
    expect(resolveAutoLayoutStructuralIndex(['a', 'absolute'], shown, 4)).toBe(1);
    expect(resolveAutoLayoutStructuralIndex(['absolute'], shown, 1)).toBe(1);
  });
});

describe('shared Auto Layout visual lines', () => {
  it('retains structural starts and actual bounds of uneven Wrap rows', () => {
    expect(
      classifyAutoLayoutLines(
        [
          item('a', 10, 10, 60, 40),
          item('b', 80, 20, 60, 20),
          item('c', 10, 70, 60, 30),
        ],
        'horizontal',
        true,
      ).map(({ start, mainStart, mainEnd, crossStart, crossEnd }) => ({
        start,
        mainStart,
        mainEnd,
        crossStart,
        crossEnd,
      })),
    ).toEqual([
      { start: 0, mainStart: 10, mainEnd: 140, crossStart: 10, crossEnd: 50 },
      { start: 2, mainStart: 10, mainEnd: 70, crossStart: 70, crossEnd: 100 },
    ]);
  });

  it('honors solver line counts when signed overlap and cross alignment obscure the row', () => {
    const items = [item('a', 80, 10, 60, 40), item('b', 20, 20, 60, 20)];
    expect(
      classifyAutoLayoutLines(items, 'horizontal', true, [2]),
    ).toHaveLength(1);
    expect(
      resolveAutoLayoutInsertionSlot(items, 100, 25, 'horizontal', true, [2])
        .index,
    ).toBe(0);
  });

  it('keeps negative overlap on one visual row in structural order', () => {
    const items = [item('a', 80, 10), item('b', 20, 10)];
    const lines = classifyAutoLayoutLines(
      items,
      'horizontal',
      true,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.items.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(
      resolveAutoLayoutInsertionSlot(items, 500, 200, 'horizontal', true)
        .index,
    ).toBe(2);
  });

  it('uses a single vertical line even for a stale wrap flag', () => {
    expect(
      classifyAutoLayoutLines(
        [item('a', 10, 10), item('b', 20, 60)],
        'vertical',
        true,
      ),
    ).toMatchObject([
      { start: 0, mainStart: 10, mainEnd: 100, crossStart: 10, crossEnd: 80 },
    ]);
  });
});
