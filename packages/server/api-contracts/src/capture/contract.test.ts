import { describe, expect, it } from 'vitest';
import {
  CaptureInputSchema,
  MAX_CAPTURE_VIEWPORT_WIDTH,
  ViewportSchema,
} from './contract';

describe('capture viewport', () => {
  it('defaults to a 1440px full-height render', () => {
    expect(ViewportSchema.parse({})).toEqual({ width: 1440, height: 900, pixelRatio: 1, fullHeight: true })
  })

  it('accepts widths up to the cap', () => {
    expect(ViewportSchema.parse({ width: MAX_CAPTURE_VIEWPORT_WIDTH }).width).toBe(4096)
  })

  it.each([MAX_CAPTURE_VIEWPORT_WIDTH + 1, 1_000_000, 0, -1, 1.5])(
    'refuses width %s',
    (width) => {
      expect(ViewportSchema.safeParse({ width }).success).toBe(false);
    },
  );
});

it('accepts the old capture input and only known editable format versions', () => {
  expect(
    CaptureInputSchema.parse({ url: 'https://example.com' }).formatVersion,
  ).toBeUndefined();
  expect(
    CaptureInputSchema.parse({ url: 'https://example.com', formatVersion: 2 })
      .formatVersion,
  ).toBe(2);
  expect(
    CaptureInputSchema.safeParse({
      url: 'https://example.com',
      formatVersion: 99,
    }).success,
  ).toBe(false);
});


it('defaults web import to pixel-perfect mode and accepts an explicit editable capture', () => {
  expect(CaptureInputSchema.parse({ url: 'https://example.com' }).mode).toBe('pixel-perfect')
  expect(CaptureInputSchema.parse({ url: 'https://example.com', mode: 'editable' }).mode).toBe('editable')
  expect(CaptureInputSchema.safeParse({ url: 'https://example.com', mode: 'unknown' }).success).toBe(false)
  expect(ViewportSchema.parse({ width: 800, height: 600 }).height).toBe(600)
})
