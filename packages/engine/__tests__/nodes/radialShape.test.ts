import { describe, it, expect } from 'vitest';
import {
  createRadialShapeComponent,
  isValidRadialPointCount,
  isPersistableInnerRatio,
  isAuthoringInnerRatio,
  isStarShape,
  DEFAULT_POLYGON_POINT_COUNT,
  DEFAULT_STAR_POINT_COUNT,
  RADIAL_MIN_AUTHORING_INNER_RATIO,
} from '../../src/nodes/radialShape';
import {
  RADIAL_MIN_POINT_COUNT,
  RADIAL_MAX_POINT_COUNT,
  DEFAULT_STAR_INNER_RATIO,
} from '../../src/geometry/radialShape';

describe('RadialShapeComponent validators', () => {
  describe('isValidRadialPointCount (persisted / import model)', () => {
    it('accepts safe integers within [3, 60]', () => {
      expect(isValidRadialPointCount(RADIAL_MIN_POINT_COUNT)).toBe(true);
      expect(isValidRadialPointCount(RADIAL_MAX_POINT_COUNT)).toBe(true);
      expect(isValidRadialPointCount(7)).toBe(true);
    });
    it('rejects out-of-range, non-integer, and non-finite counts', () => {
      expect(isValidRadialPointCount(2)).toBe(false);
      expect(isValidRadialPointCount(61)).toBe(false);
      expect(isValidRadialPointCount(5.5)).toBe(false);
      expect(isValidRadialPointCount(Number.NaN)).toBe(false);
      expect(isValidRadialPointCount(Number.POSITIVE_INFINITY)).toBe(false);
    });
  });

  describe('isPersistableInnerRatio (persisted / import model)', () => {
    it('accepts undefined (polygon) and finite ratios in [0, 1], including exact 0', () => {
      expect(isPersistableInnerRatio(undefined)).toBe(true);
      expect(isPersistableInnerRatio(0)).toBe(true);
      expect(isPersistableInnerRatio(1)).toBe(true);
      expect(isPersistableInnerRatio(0.382)).toBe(true);
    });
    it('rejects ratios outside [0, 1] and non-finite', () => {
      expect(isPersistableInnerRatio(-0.1)).toBe(false);
      expect(isPersistableInnerRatio(1.5)).toBe(false);
      expect(isPersistableInnerRatio(Number.NaN)).toBe(false);
    });
  });

  describe('isAuthoringInnerRatio (UI control range)', () => {
    it('accepts [0.001, 1] but rejects exact 0', () => {
      expect(isAuthoringInnerRatio(RADIAL_MIN_AUTHORING_INNER_RATIO)).toBe(
        true,
      );
      expect(isAuthoringInnerRatio(1)).toBe(true);
      expect(isAuthoringInnerRatio(0.382)).toBe(true);
      expect(isAuthoringInnerRatio(0)).toBe(false);
      expect(isAuthoringInnerRatio(1.2)).toBe(false);
    });
  });
});

describe('createRadialShapeComponent (authoring constructor)', () => {
  it('builds a polygon component (no innerRatio) from a valid count', () => {
    const c = createRadialShapeComponent(DEFAULT_POLYGON_POINT_COUNT);
    expect(c).toEqual({ pointCount: DEFAULT_POLYGON_POINT_COUNT });
    expect('innerRatio' in c).toBe(false);
    expect(isStarShape(c)).toBe(false);
  });

  it('builds a star component from a valid count + ratio', () => {
    const c = createRadialShapeComponent(
      DEFAULT_STAR_POINT_COUNT,
      DEFAULT_STAR_INNER_RATIO,
    );
    expect(c).toEqual({
      pointCount: DEFAULT_STAR_POINT_COUNT,
      innerRatio: DEFAULT_STAR_INNER_RATIO,
    });
    expect(isStarShape(c)).toBe(true);
  });

  it('rejects a point count outside [3, 60]', () => {
    expect(() => createRadialShapeComponent(2)).toThrow(RangeError);
    expect(() => createRadialShapeComponent(61)).toThrow(RangeError);
    expect(() => createRadialShapeComponent(4.2)).toThrow(RangeError);
  });

  it('rejects a star ratio outside the authoring range [0.001, 1] (incl. exact 0)', () => {
    expect(() => createRadialShapeComponent(5, 0)).toThrow(RangeError);
    expect(() => createRadialShapeComponent(5, 1.5)).toThrow(RangeError);
    expect(() => createRadialShapeComponent(5, -0.2)).toThrow(RangeError);
  });
});
