import { describe, expect, it, vi } from 'vitest';
import * as contactsModule from '../../src/snapping/getSnapContacts';
import * as snapping from '../../src/snapping';
import type { SnapTarget } from '../../src/snapping';

const buttons: SnapTarget[] = [
  { id: 'a', kind: 'object', bounds: { x: 20, y: 50, width: 20, height: 10 } },
  { id: 'b', kind: 'object', bounds: { x: 80, y: 50, width: 20, height: 10 } },
];
const moving = { x: 10, y: 0, width: 100, height: 49 };

describe('snap relationship feedback', () => {
  it('bounds marker lines on the moving box and rebuilds them on normalization', () => {
    const result = snapping.computeSnap(moving, buttons, 5);
    expect(result.guides.filter((g) => g.axis === 'y')).toEqual([
      {
        axis: 'y',
        value: 50,
        sourceId: 'a',
        from: 10,
        to: 110,
        contacts: [
          { x: 10, y: 50 },
          { x: 110, y: 50 },
        ],
      },
      {
        axis: 'y',
        value: 50,
        sourceId: 'b',
        from: 10,
        to: 110,
        contacts: [
          { x: 10, y: 50 },
          { x: 110, y: 50 },
        ],
      },
    ]);
    const lines = snapping.reconcileSnapGuides(
      { x: 9, y: 1, width: 102, height: 49 },
      result.guides,
    );
    expect(lines).not.toEqual([]);
    expect(
      lines.every((line) =>
        line.contacts.every((p) => p.y === 50 && (p.x === 9 || p.x === 111)),
      ),
    ).toBe(true);
  });
  it('marks a center relationship only on the moving point', () => {
    const result = snapping.computeSnap(
      { x: 29, y: 200, width: 0, height: 0 },
      [buttons[0]!],
      5,
    );
    expect(
      result.guides.find((g) => g.axis === 'x' && g.value === 30)?.contacts,
    ).toEqual([{ x: 30, y: 200 }]);
  });
  it('places center guides on the moving outline rather than inside the box', () => {
    const result = snapping.computeSnap(
      { x: 19, y: 200, width: 20, height: 40 },
      [buttons[0]!],
      5,
    );
    expect(
      result.guides.find((g) => g.axis === 'x' && g.value === 30)?.contacts,
    ).toEqual([
      { x: 30, y: 200 },
      { x: 30, y: 240 },
    ]);
  });
  it('drops guides after lost contact or target removal', () => {
    const decision = snapping.resolveSnapCandidates(moving, buttons, 5);
    expect(
      snapping.collectSnapRelations(
        { ...moving, height: 51 },
        buttons,
        decision,
      ),
    ).toEqual([]);

    // The target-removal probe must still have both original relationships.
    expect(
      decision.matches.map(({ sourceId, movingKey, targetKey }) => ({
        sourceId,
        movingKey,
        targetKey,
      })),
    ).toEqual([
      { sourceId: 'a', movingKey: 'bottom', targetKey: 'top' },
      { sourceId: 'b', movingKey: 'bottom', targetKey: 'top' },
    ]);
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
    expect(lines[0]?.contacts).toEqual([{ x: 20, y: 50 }]);
  });
});

it('computes moving-box contacts once per guide coordinate, independent of sources', () => {
  const contactCalls = vi.spyOn(contactsModule, 'getSnapContacts');
  try {
    const targets: SnapTarget[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `source-${i}`,
      kind: 'object',
      bounds: { x: 100 + i * 40, y: 20, width: 20, height: 20 },
    }));
    const result = snapping.computeSnap(
      { x: 20, y: 21, width: 20, height: 20 },
      targets,
      5,
    );
    expect(result.y).toBe(20);
    expect(result.guides).toHaveLength(3000);
    expect(new Set(result.guides.map((line) => line.sourceId)).size).toBe(1000);
    expect(contactCalls).toHaveBeenCalledTimes(3);
    expect(result.guides.every((line) => line.contacts.length === 2)).toBe(
      true,
    );
    contactCalls.mockClear();
    const final = snapping.reconcileSnapGuides(
      { x: 19, y: 20, width: 22, height: 20 },
      result.guides,
    );
    expect(final).toHaveLength(3000);
    expect(contactCalls).toHaveBeenCalledTimes(3);
    expect(
      final.every(
        (line) => line.contacts[0]?.x === 19 && line.contacts[1]?.x === 41,
      ),
    ).toBe(true);
  } finally {
    contactCalls.mockRestore();
  }
});
