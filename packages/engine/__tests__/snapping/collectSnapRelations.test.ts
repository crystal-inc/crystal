import { describe, expect, it } from 'vitest';
import * as snapping from '../../src/snapping';
import type { SnapTarget } from '../../src/snapping';

const buttons: SnapTarget[] = [
  { id: 'a', kind: 'object', bounds: { x: 20, y: 50, width: 20, height: 10 } },
  { id: 'b', kind: 'object', bounds: { x: 80, y: 50, width: 20, height: 10 } },
];
const moving = { x: 10, y: 0, width: 100, height: 49 };

describe('snap relationship feedback', () => {
  it('puts markers on the aligned button boundaries and bounds the line', () => {
    const result = snapping.computeSnap(moving, buttons, 5);
    expect(result.guides.filter((g) => g.axis === 'y')).toEqual([
      {
        axis: 'y',
        value: 50,
        sourceId: 'a',
        from: 10,
        to: 110,
        contacts: [
          { x: 20, y: 50 },
          { x: 40, y: 50 },
        ],
      },
      {
        axis: 'y',
        value: 50,
        sourceId: 'b',
        from: 10,
        to: 110,
        contacts: [
          { x: 80, y: 50 },
          { x: 100, y: 50 },
        ],
      },
    ]);
  });
  it('marks a center relationship at the actual target center', () => {
    const result = snapping.computeSnap(
      { x: 29, y: 200, width: 0, height: 0 },
      [buttons[0]!],
      5,
    );
    expect(
      result.guides.find((g) => g.axis === 'x' && g.value === 30)?.contacts,
    ).toEqual([{ x: 30, y: 55 }]);
  });
  it('drops a guide when final normalization no longer meets the target', () => {
    const decision = snapping.resolveSnapCandidates(moving, buttons, 5);
    expect(
      snapping.collectSnapRelations(
        { ...moving, height: 51 },
        buttons,
        decision,
      ),
    ).toEqual([]);
  });
  it('drops relationships to a target removed during a gesture', () => {
    const decision = snapping.resolveSnapCandidates(moving, buttons, 5);
    expect(
      snapping.collectSnapRelations({ ...moving, height: 50 }, [], decision),
    ).toEqual([]);
  });
  it('deduplicates matching feature pairs at a zero-sized moving point', () => {
    const result = snapping.computeSnap(
      { x: 20, y: 49, width: 0, height: 0 },
      [buttons[0]!],
      5,
    );
    const lines = result.guides.filter((g) => g.axis === 'y' && g.value === 50);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.contacts).toEqual([
      { x: 20, y: 50 },
      { x: 40, y: 50 },
    ]);
  });
});
