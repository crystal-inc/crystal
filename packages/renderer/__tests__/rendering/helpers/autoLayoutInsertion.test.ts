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

  it('uses the visual line before the main-axis midpoint', () => {
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, 70, 'horizontal', true).index,
    ).toBe(2);
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 75, 70, 'horizontal', true).index,
    ).toBe(3);
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 140, 70, 'horizontal', true)
        .index,
    ).toBe(4);
  });

  it('names the chosen line so a row end differs from the next row start', () => {
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 140, 20, 'horizontal', true),
    ).toEqual({ index: 2, line: 0 });
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 20, 70, 'horizontal', true),
    ).toEqual({ index: 2, line: 1 });
  });

  it('chooses the nearest line above, between, and below line bands', () => {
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
  });

  it('splits equal-x one-item rows by their cross-axis geometry', () => {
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
  });

  it('keeps signed primary-axis overlap on one visual row', () => {
    const overlapping = [item('a', 80, 10), item('b', 20, 10)];

    expect(
      resolveAutoLayoutInsertionSlot(overlapping, 500, 200, 'horizontal', true)
        .index,
    ).toBe(2);
  });

  it('keeps the flat midpoint policy when wrapping is disabled', () => {
    expect(
      resolveAutoLayoutInsertionSlot(wrapped, 75, 200, 'horizontal', false)
        .index,
    ).toBe(1);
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
  });

  it('falls back to the last line past the final item', () => {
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

  it.each([
    { name: 'before', flowSlot: 0, expected: 1 },
    { name: 'between', flowSlot: 1, expected: 3 },
    { name: 'after', flowSlot: 2, expected: 4 },
  ])(
    'maps a $name flow slot into the full child list',
    ({ flowSlot, expected }) => {
      expect(resolveAutoLayoutStructuralIndex(structural, flow, flowSlot)).toBe(
        expected,
      );
    },
  );

  it('appends when the layout has no visible flow children', () => {
    expect(resolveAutoLayoutStructuralIndex(structural, [], 0)).toBe(
      structural.length,
    );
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

  it('ignores stale line counts that do not account for the supplied flow children', () => {
    expect(
      classifyAutoLayoutLines(
        [item('a', 10, 10), item('b', 10, 60)],
        'horizontal',
        true,
        [3],
      ),
    ).toHaveLength(2);
  });

  it('keeps negative main-axis overlap in structural flow order', () => {
    const lines = classifyAutoLayoutLines(
      [item('a', 80, 10), item('b', 20, 10)],
      'horizontal',
      true,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.items.map(({ id }) => id)).toEqual(['a', 'b']);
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
