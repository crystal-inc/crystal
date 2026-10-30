import { describe, it, expect } from 'vitest';
import {
  overlapsFrame,
  getIntersectionArea,
  boundsOverlapQuad,
  boundsIntersectQuad,
  marqueeOverlapsOutline,
} from '../../src/geometry/bounds';

describe('overlapsFrame', () => {
  it('returns true when overlap exceeds threshold', () => {
    const item = { x: 0, y: 0, width: 100, height: 100 };
    const frame = { x: 10, y: 10, width: 200, height: 200 };
    expect(overlapsFrame(item, frame, 0.55)).toBe(true);
  });

  it('returns false when overlap is insufficient', () => {
    const item = { x: 0, y: 0, width: 100, height: 100 };
    const frame = { x: 90, y: 90, width: 200, height: 200 };
    expect(overlapsFrame(item, frame, 0.55)).toBe(false);
  });

  it('returns false for zero-size items', () => {
    expect(
      overlapsFrame(
        { x: 0, y: 0, width: 0, height: 0 },
        { x: 0, y: 0, width: 100, height: 100 },
        0.55,
      ),
    ).toBe(false);
  });
});

describe('getIntersectionArea', () => {
  it('calculates overlap area', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 };
    const b = { x: 50, y: 50, width: 100, height: 100 };
    expect(getIntersectionArea(a, b)).toBe(2500);
  });

  it('returns 0 for non-overlapping bounds', () => {
    const a = { x: 0, y: 0, width: 50, height: 50 };
    const b = { x: 100, y: 100, width: 50, height: 50 };
    expect(getIntersectionArea(a, b)).toBe(0);
  });
});

describe('marqueeOverlapsOutline', () => {
  const slice = { x: 0, y: 0, width: 100, height: 100 };

  it('returns false when marquee does not overlap at all', () => {
    expect(
      marqueeOverlapsOutline(slice, { x: 200, y: 200, width: 10, height: 10 }),
    ).toBe(false);
  });

  it('returns false when marquee is strictly inside the slice interior', () => {
    expect(
      marqueeOverlapsOutline(slice, { x: 10, y: 10, width: 50, height: 50 }),
    ).toBe(false);
  });

  it('returns true when marquee crosses an edge', () => {
    expect(
      marqueeOverlapsOutline(slice, { x: -10, y: 40, width: 50, height: 20 }),
    ).toBe(true);
  });

  it('returns true when marquee fully contains the slice', () => {
    expect(
      marqueeOverlapsOutline(slice, {
        x: -10,
        y: -10,
        width: 200,
        height: 200,
      }),
    ).toBe(true);
  });

  it('returns true when marquee touches an edge exactly (not strictly inside)', () => {
    // Marquee left edge sits on slice's left edge — outline touched
    expect(
      marqueeOverlapsOutline(slice, { x: 0, y: 10, width: 50, height: 50 }),
    ).toBe(true);
  });
});

describe('boundsOverlapQuad', () => {
  const diamond = [
    { x: 0, y: -10 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
    { x: -10, y: 0 },
  ] as const;

  it.each([
    [{ x: -1, y: -9, width: 2, height: 2 }, true],
    [{ x: -20, y: -20, width: 40, height: 40 }, true],
    [{ x: -1, y: -1, width: 2, height: 2 }, true],
    [{ x: 8, y: 8, width: 1, height: 1 }, false],
    [{ x: 10, y: -1, width: 2, height: 2 }, false],
    [{ x: -1, y: -1, width: 0, height: 2 }, false],
  ] as const)('tests positive area for %j', (bounds, expected) => {
    expect(boundsOverlapQuad(bounds, diamond)).toBe(expected);
    expect(
      boundsOverlapQuad(bounds, [
        diamond[3],
        diamond[2],
        diamond[1],
        diamond[0],
      ]),
    ).toBe(expected);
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
  it.each([
    [
      [
        { x: 100, y: 40 },
        { x: 120, y: 40 },
        { x: 120, y: 60 },
        { x: 100, y: 60 },
      ],
      true,
    ],
    [
      [
        { x: 101, y: 40 },
        { x: 120, y: 40 },
        { x: 120, y: 60 },
        { x: 101, y: 60 },
      ],
      false,
    ],
    [
      [
        { x: -20, y: 50 },
        { x: 20, y: 50 },
        { x: 20, y: 50 },
        { x: -20, y: 50 },
      ],
      true,
    ],
    [
      [
        { x: -20, y: 110 },
        { x: 20, y: 110 },
        { x: 20, y: 110 },
        { x: -20, y: 110 },
      ],
      false,
    ],
    [
      [
        { x: 50, y: 50 },
        { x: 50, y: 50 },
        { x: 50, y: 50 },
        { x: 50, y: 50 },
      ],
      true,
    ],
    [
      [
        { x: -10, y: 90 },
        { x: 90, y: -10 },
        { x: 90, y: -10 },
        { x: -10, y: 90 },
      ],
      true,
    ],
    [
      [
        { x: 90, y: 120 },
        { x: 120, y: 90 },
        { x: 120, y: 90 },
        { x: 90, y: 120 },
      ],
      false,
    ],
  ] as const)('tests closed box intersection for %j', (corners, expected) => {
    expect(boundsIntersectQuad(bounds, corners)).toBe(expected);
  });
});
