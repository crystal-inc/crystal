import { describe, it, expect } from 'vitest';
import {
  overlapsFrame,
  getIntersectionArea,
  boundsOverlapQuad,
  boundsIntersectQuad,
  marqueeOverlapsOutline,
} from '../../src/geometry/bounds';

describe('axis-aligned bounds', () => {
  it('measures exact intersection area and rejects overlap below the frame threshold', () => {
    const item = { x: 0, y: 0, width: 100, height: 100 };
    const mostlyCovered = { x: 10, y: 10, width: 200, height: 200 };
    const barelyCovered = { x: 90, y: 90, width: 200, height: 200 };
    expect(overlapsFrame(item, mostlyCovered, 0.55)).toBe(true);
    expect(overlapsFrame(item, barelyCovered, 0.55)).toBe(false);
    expect(overlapsFrame({ ...item, width: 0, height: 0 }, item, 0.55)).toBe(
      false,
    );
    expect(
      getIntersectionArea(item, { x: 50, y: 50, width: 100, height: 100 }),
    ).toBe(2500);
    expect(
      getIntersectionArea(
        { ...item, width: 50, height: 50 },
        { x: 100, y: 100, width: 50, height: 50 },
      ),
    ).toBe(0);
  });

  it('tests the visible Slice outline against disjoint, interior and edge marquees', () => {
    const slice = { x: 0, y: 0, width: 100, height: 100 };
    for (const [label, bounds, expected] of [
      ['disjoint', { x: 200, y: 200, width: 10, height: 10 }, false],
      ['strictly inside', { x: 10, y: 10, width: 50, height: 50 }, false],
      ['crosses the left edge', { x: -10, y: 40, width: 50, height: 20 }, true],
      ['encloses the slice', { x: -10, y: -10, width: 200, height: 200 }, true],
      ['touches the left edge', { x: 0, y: 10, width: 50, height: 50 }, true],
    ] as const) {
      expect.soft(marqueeOverlapsOutline(slice, bounds), label).toBe(expected);
    }
  });
});

describe('boundsOverlapQuad', () => {
  const diamond = [
    { x: 0, y: -10 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
    { x: -10, y: 0 },
  ] as const;

  it('uses positive area for both quad windings', () => {
    const reverseWinding = [
      diamond[3],
      diamond[2],
      diamond[1],
      diamond[0],
    ] as const;
    for (const [label, bounds, expected] of [
      ['near a vertex', { x: -1, y: -9, width: 2, height: 2 }, true],
      ['contains the quad', { x: -20, y: -20, width: 40, height: 40 }, true],
      ['contained by the quad', { x: -1, y: -1, width: 2, height: 2 }, true],
      [
        'outside the outline but inside its AABB',
        { x: 8, y: 8, width: 1, height: 1 },
        false,
      ],
      ['touches at a point', { x: 10, y: -1, width: 2, height: 2 }, false],
      ['zero width', { x: -1, y: -1, width: 0, height: 2 }, false],
    ] as const) {
      expect.soft(boundsOverlapQuad(bounds, diamond), label).toBe(expected);
      expect
        .soft(
          boundsOverlapQuad(bounds, reverseWinding),
          `${label}: reverse winding`,
        )
        .toBe(expected);
    }
  });

  it('detects crossed edges even when neither shape contains the other’s corners', () => {
    const quad = [
      { x: -10, y: -1 },
      { x: 10, y: -1 },
      { x: 10, y: 1 },
      { x: -10, y: 1 },
    ] as const;
    expect(
      boundsOverlapQuad({ x: -1, y: -10, width: 2, height: 20 }, quad),
    ).toBe(true);
  });

  it('rejects a collapsed quad', () => {
    const quad = [
      { x: 0, y: -1 },
      { x: 0, y: -1 },
      { x: 0, y: 1 },
      { x: 0, y: 1 },
    ] as const;
    expect(
      boundsOverlapQuad({ x: -1, y: -10, width: 2, height: 20 }, quad),
    ).toBe(false);
  });
});

describe('boundsIntersectQuad', () => {
  const bounds = { x: 0, y: 0, width: 100, height: 100 };
  it('includes exact contact and treats collapsed quads as segments or points', () => {
    const cases = [
      [
        'touching quad',
        [
          { x: 100, y: 40 },
          { x: 120, y: 40 },
          { x: 120, y: 60 },
          { x: 100, y: 60 },
        ],
        true,
      ],
      [
        'disjoint quad',
        [
          { x: 101, y: 40 },
          { x: 120, y: 40 },
          { x: 120, y: 60 },
          { x: 101, y: 60 },
        ],
        false,
      ],
      [
        'crossing segment',
        [
          { x: -20, y: 50 },
          { x: 20, y: 50 },
          { x: 20, y: 50 },
          { x: -20, y: 50 },
        ],
        true,
      ],
      [
        'disjoint segment',
        [
          { x: -20, y: 110 },
          { x: 20, y: 110 },
          { x: 20, y: 110 },
          { x: -20, y: 110 },
        ],
        false,
      ],
      [
        'interior point',
        [
          { x: 50, y: 50 },
          { x: 50, y: 50 },
          { x: 50, y: 50 },
          { x: 50, y: 50 },
        ],
        true,
      ],
      [
        'diagonal segment crossing the box',
        [
          { x: -10, y: 90 },
          { x: 90, y: -10 },
          { x: 90, y: -10 },
          { x: -10, y: 90 },
        ],
        true,
      ],
      [
        'diagonal outside the box',
        [
          { x: 90, y: 120 },
          { x: 120, y: 90 },
          { x: 120, y: 90 },
          { x: 90, y: 120 },
        ],
        false,
      ],
    ] as const;
    for (const [label, corners, expected] of cases) {
      expect.soft(boundsIntersectQuad(bounds, corners), label).toBe(expected);
    }
  });
});
