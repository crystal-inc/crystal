import { describe, expect, it } from 'vitest';
import {
  resolveAutoLayoutInsertionIndex,
  resolveAutoLayoutStructuralIndex,
} from '../../src/interactions/gestures/NodeDragInteraction/autoLayoutInsertion';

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
      resolveAutoLayoutInsertionIndex(wrapped, 20, 70, 'horizontal', true),
    ).toBe(2);
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 75, 70, 'horizontal', true),
    ).toBe(3);
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 140, 70, 'horizontal', true),
    ).toBe(4);
  });

  it('chooses the nearest line above, between, and below line bands', () => {
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 20, -20, 'horizontal', true),
    ).toBe(0);
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 20, 56, 'horizontal', true),
    ).toBe(2);
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 20, 200, 'horizontal', true),
    ).toBe(2);
  });

  it('splits equal-x one-item rows by their cross-axis geometry', () => {
    const onePerRow = [
      item('a', 10, 10),
      item('b', 10, 60),
      item('c', 10, 110),
    ];

    expect(
      resolveAutoLayoutInsertionIndex(onePerRow, 20, 70, 'horizontal', true),
    ).toBe(1);
    expect(
      resolveAutoLayoutInsertionIndex(onePerRow, 20, 120, 'horizontal', true),
    ).toBe(2);
  });

  it('keeps signed primary-axis overlap on one visual row', () => {
    const overlapping = [item('a', 80, 10), item('b', 20, 10)];

    expect(
      resolveAutoLayoutInsertionIndex(
        overlapping,
        500,
        200,
        'horizontal',
        true,
      ),
    ).toBe(2);
  });

  it('keeps the flat midpoint policy when wrapping is disabled', () => {
    expect(
      resolveAutoLayoutInsertionIndex(wrapped, 75, 200, 'horizontal', false),
    ).toBe(1);
  });

  it('uses vertical midpoints for an unwrapped vertical layout', () => {
    expect(
      resolveAutoLayoutInsertionIndex(
        [item('a', 10, 10), item('b', 10, 60)],
        500,
        55,
        'vertical',
        false,
      ),
    ).toBe(1);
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
  ])('maps a $name flow slot into the full child list', ({ flowSlot, expected }) => {
    expect(
      resolveAutoLayoutStructuralIndex(structural, flow, flowSlot),
    ).toBe(expected);
  });

  it('appends when the layout has no visible flow children', () => {
    expect(resolveAutoLayoutStructuralIndex(structural, [], 0)).toBe(
      structural.length,
    );
  });
});
