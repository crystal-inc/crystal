import { expect, it } from 'vitest';
import type { SnapLine } from '@repo/engine/snapping';
import { projectSnapLines } from '../../../src/render-core/chrome/projectSnapLines';

const line = (from: number, to: number, sourceId: string): SnapLine => ({
  axis: 'x',
  value: 10,
  from,
  to,
  sourceId,
  contacts: [
    { x: 10, y: 30 },
    { x: 10, y: 60 },
  ],
});

it('unions unsorted visible segments while preserving gaps, group keys and unique contacts', () => {
  const axis = line(0, 80, 'other-axis');
  const guides: SnapLine[] = [
    line(50, 80, 'a'),
    line(0, 50, 'b'),
    line(20, 40, 'c'),
    {
      ...line(60, 90, 'd'),
      contacts: [
        { x: 10, y: 60 },
        { x: 10, y: 70 },
      ],
    },
    { ...line(120, 110, 'e'), contacts: [{ x: 10, y: 120 }] },
    { ...axis, axis: 'y' },
    { ...axis, value: 11 },
  ];
  const before = structuredClone(guides);
  expect(projectSnapLines(guides)).toEqual([
    {
      axis: 0,
      value: 10,
      from: 0,
      to: 90,
      contacts: [
        { x: 10, y: 30 },
        { x: 10, y: 60 },
        { x: 10, y: 70 },
      ],
    },
    {
      axis: 0,
      value: 10,
      from: 110,
      to: 120,
      contacts: [{ x: 10, y: 120 }],
    },
    { axis: 1, value: 10, from: 0, to: 80, contacts: axis.contacts },
    { axis: 0, value: 11, from: 0, to: 80, contacts: axis.contacts },
  ]);
  expect(guides).toEqual(before);
  expect(projectSnapLines([])).toEqual([]);
});
