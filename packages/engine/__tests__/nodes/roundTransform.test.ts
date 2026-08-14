import { describe, expect, it } from 'vitest';
import { roundTransform } from '../../src/nodes/roundTransform';
import { normalizeTransformForWrite } from '../../src/nodes/normalizeTransformForWrite';

describe('roundTransform', () => {
  it('snaps position and size to whole pixels', () => {
    expect(roundTransform({ x: 10.4, y: -3.5, width: 47.25, height: 9.75 })).toEqual({
      x: 10,
      y: -3,
      width: 47,
      height: 10,
    });
  });

  it('leaves fields the partial does not carry absent', () => {
    // A patch is MERGED onto the stored transform, so inventing a field here
    // would overwrite one the caller never touched.
    expect(roundTransform({ width: 12.6 })).toEqual({ width: 13 });
  });

  it('leaves rotation and skew alone', () => {
    const t = { rotation: 30.5, skew: -18.937 };
    expect(roundTransform(t)).toEqual(t);
  });
});

/**
 * ROUNDING IS THE ONLY STEP THAT CAN DELETE A BOX. A node stored with a zero
 * extent advertises no handles and no rotate corners, and a gesture asking how
 * much longer an axis should get has no ratio to grow from — so nothing on the
 * canvas can give it its size back. Every gesture writes through here, so the
 * guarantee belongs here rather than in whichever one happens to reach zero
 * first (a resize dragged onto its own anchor is only the easiest way).
 */
describe('roundTransform keeps a positive extent positive', () => {
  it.each([
    { name: 'a hair above zero', extent: 1e-6 },
    { name: 'the resize scale floor on a 400-wide box', extent: 400 * 1e-4 },
    { name: 'just under half a pixel', extent: 0.499999 },
  ])('$name → 1, not 0', ({ extent }) => {
    expect(Math.round(extent)).toBe(0); // the case is not vacuous
    expect(roundTransform({ width: extent }).width).toBe(1);
    expect(roundTransform({ height: extent }).height).toBe(1);
  });

  it('leaves a genuine zero at zero', () => {
    // The caller meant it, and a write that did not change an extent must not
    // silently inflate one that was already nought.
    expect(roundTransform({ width: 0, height: 0 })).toEqual({ width: 0, height: 0 });
  });

  it('does not disturb an extent that already rounds to one or more', () => {
    expect(roundTransform({ width: 0.5 }).width).toBe(1);
    expect(roundTransform({ width: 1.4 }).width).toBe(1);
    expect(roundTransform({ width: 2.5 }).width).toBe(3);
  });
});

/**
 * The guard lives behind the per-type write policy, so it reaches only the
 * types that asked to be snapped. A `line` keeps its canonical zero-height
 * polyline and its fractional geometry, which is exactly why the clamp could
 * not live in the gesture that first needed it.
 */
describe('normalizeTransformForWrite applies the guard per node type', () => {
  it('clamps a rounded type', () => {
    expect(normalizeTransformForWrite('rect', { width: 0.04 }).width).toBe(1);
  });

  it.each(['line', 'arrow'] as const)('leaves an exact type untouched: %s', (type) => {
    expect(normalizeTransformForWrite(type, { width: 0.04, height: 0 })).toEqual({
      width: 0.04,
      height: 0,
    });
  });
});
