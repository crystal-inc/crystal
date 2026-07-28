import { describe, expect, it } from 'vitest';
import { calculateViewportBoxClickSize } from '../../src/interactions/helpers/viewportBoxSize';

describe('calculateViewportBoxClickSize', () => {
  it('clamps configured width and height independently', () => {
    expect(
      calculateViewportBoxClickSize(1000, 1, {
        width: 500,
        height: 300,
      }),
    ).toEqual({ width: 500, height: 300 });
  });

  it('rounds the responsive world size on both axes', () => {
    expect(
      calculateViewportBoxClickSize(1003, 2, {
        width: 500,
        height: 300,
      }),
    ).toEqual({ width: 251, height: 251 });
  });

  it('keeps the responsive world size at least four units', () => {
    expect(
      calculateViewportBoxClickSize(1, 1, {
        width: 500,
        height: 300,
      }),
    ).toEqual({ width: 4, height: 4 });
  });
});
