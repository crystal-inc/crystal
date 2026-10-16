import { expect, it } from 'vitest';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';

it('rounds a display density up to a whole capture ratio within 1–3', () => {
  expect(capturePixelRatio(1)).toBe(1);
  expect(capturePixelRatio(1.25)).toBe(2);
  expect(capturePixelRatio(1.5)).toBe(2);
  expect(capturePixelRatio(2)).toBe(2);
  expect(capturePixelRatio(0.5)).toBe(1);
  expect(capturePixelRatio(4)).toBe(3);
  expect(capturePixelRatio(Number.NaN)).toBe(1);
  expect(capturePixelRatio(Number.POSITIVE_INFINITY)).toBe(1);
});
