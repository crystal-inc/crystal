import { expect, it } from 'vitest';
import { coverBackgroundCrop } from '../src/css-background-image';
it('preserves CSS cover and percentage positioning without stretching the image', () => {
  expect(
    coverBackgroundCrop(
      { width: 200, height: 100 },
      { width: 100, height: 100 },
      '50%',
      '44%',
    ),
  ).toEqual([1, 0, 0, 0, 0.5, 0.22]);
});
it('crops a wide image horizontally and respects a pixel position', () => {
  expect(
    coverBackgroundCrop(
      { width: 100, height: 100 },
      { width: 200, height: 100 },
      '0px',
      '50%',
    ),
  ).toEqual([0.5, 0, 0, 0, 1, 0]);
});
