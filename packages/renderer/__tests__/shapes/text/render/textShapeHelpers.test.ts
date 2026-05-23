import { describe, it, expect } from 'vitest';
import { sizeBucketFor } from '../../../../src/shapes/text/render/textShapeHelpers';

describe('sizeBucketFor', () => {
  it('rounds to whole pixels so adjacent sizes share atlas tiles', () => {
    expect(sizeBucketFor(16)).toBe(16);
    expect(sizeBucketFor(16.4)).toBe(16);
    expect(sizeBucketFor(16.5)).toBe(17);
    expect(sizeBucketFor(17)).toBe(17);
    expect(sizeBucketFor(40)).toBe(40);
    expect(sizeBucketFor(40.49)).toBe(40);
  });

  it('clamps to 1 below the minimum', () => {
    expect(sizeBucketFor(0)).toBe(1);
    expect(sizeBucketFor(-3)).toBe(1);
    expect(sizeBucketFor(0.4)).toBe(1);
  });
});
