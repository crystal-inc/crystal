import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspectFontFace } from '../../src/utils/sfnt';

const FONTS = join(
  __dirname,
  '../../../../packages/client/product/src/assets/fonts',
);
const font = (name: string) => new Uint8Array(readFileSync(join(FONTS, name)));

describe('inspectFontFace', () => {
  it('reads the weight axis and weight class a face declares', () => {
    expect(inspectFontFace(font('InterVariable.ttf'))).toEqual({
      weightAxis: { min: 100, default: 400, max: 900 },
      weightClass: 400,
    });
    expect(inspectFontFace(font('InterVariable-Bold.ttf'))?.weightClass).toBe(
      700,
    );
  });

  it('reports a face without an fvar weight axis as static', () => {
    expect(
      inspectFontFace(font('NotoSansArabic-Regular.ttf'))?.weightAxis,
    ).toBeNull();
  });

  it('answers null instead of throwing for bytes it cannot read', () => {
    const inter = font('InterVariable.ttf');
    expect(inspectFontFace(new Uint8Array([7, 0, 0]))).toBeNull();
    expect(inspectFontFace(inter.subarray(0, 64))).toBeNull();
  });
});
