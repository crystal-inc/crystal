import { expect, it } from 'vitest';
import { fillOrder } from '@/features/canvas-autocomplete/catalogue/fillOrder';

it('fills every round of one root before the next root, then descendants breadth-first', () => {
  expect(fillOrder([2, 0], [5, 3, 4], 3)).toEqual([
    [2, 0],
    [2, 1],
    [2, 2],
    [0, 0],
    [0, 1],
    [0, 2],
    [5, 0],
    [3, 0],
    [4, 0],
    [5, 1],
    [3, 1],
    [4, 1],
    [5, 2],
    [3, 2],
    [4, 2],
  ]);
});

it('emits only the descendant breadth-first phase when there are no roots', () => {
  expect(fillOrder([], [5, 3, 4], 2)).toEqual([
    [5, 0],
    [3, 0],
    [4, 0],
    [5, 1],
    [3, 1],
    [4, 1],
  ]);
});

it('emits only the root depth-first phase when there are no descendants', () => {
  expect(fillOrder([2, 0], [], 2)).toEqual([
    [2, 0],
    [2, 1],
    [0, 0],
    [0, 1],
  ]);
});
