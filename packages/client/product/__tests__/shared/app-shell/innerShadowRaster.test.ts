import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInnerShadowPixels } from '@/shared/app-shell/components/work-surface-frame/innerShadowRaster';

const black = { red: 0, green: 0, blue: 0, alpha: 1 } as const;

describe('createInnerShadowPixels', () => {
  it('keeps the shadow inside the source mask', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 64, maxLength: 64 }),
        fc.double({ min: 0.5, max: 3, noNaN: true }),
        (mask, sigma) => {
          const clampedMask = new Uint8ClampedArray(mask);
          const pixels = createInnerShadowPixels(clampedMask, 8, 8, [
            { color: black, sigma },
          ]);

          for (let index = 0; index < clampedMask.length; index += 1) {
            expect(pixels[index * 4 + 3]).toBeLessThanOrEqual(
              clampedMask[index]!,
            );
          }
        },
      ),
    );
  });

  it('darkens the inside edge of a symmetric mask symmetrically', () => {
    const size = 15;
    const mask = new Uint8ClampedArray(size * size);
    for (let y = 2; y < size - 2; y += 1) {
      for (let x = 2; x < size - 2; x += 1) {
        mask[y * size + x] = 255;
      }
    }

    const pixels = createInnerShadowPixels(mask, size, size, [
      { color: black, sigma: 1.5 },
    ]);
    const alphaAt = (x: number, y: number) => pixels[(y * size + x) * 4 + 3]!;

    expect(alphaAt(2, 7)).toBeGreaterThan(0);
    expect(alphaAt(2, 7)).toBe(alphaAt(12, 7));
    expect(alphaAt(7, 2)).toBe(alphaAt(7, 12));
    expect(alphaAt(7, 7)).toBeLessThan(alphaAt(2, 7));
    expect(alphaAt(1, 7)).toBe(0);
  });
});
