import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as hb from 'harfbuzzjs';
import { describe, expect, it } from 'vitest';
import {
  createFontTableMeasureContextFactory,
  preparedFaceCount,
  MissingFontFaceError,
  UnusableFontFaceError,
  type MeasurableFontFace,
} from '../../src/geometry-projection/fontTableMeasure';

// The renderer's vitest environment is jsdom, where `import.meta.url` is an http URL rather than a
// file one, so the font is resolved from the package root (vitest's cwd) instead.
const interBytes = new Uint8Array(
  readFileSync(
    resolve(
      process.cwd(),
      '../render-core/src/text/text_fonts/Inter-Regular.ttf',
    ),
  ),
);

function faces(): readonly MeasurableFontFace[] {
  return [
    {
      cacheKey: 'inter-regular',
      family: 'Inter',
      weight: 400,
      italic: false,
      bytes: interBytes,
    },
  ];
}

/** Exactly what `buildCanvasFontString` writes (shapes/text/fontString.ts). */
function productionFontString(
  weight: number,
  sizePx: number,
  italic = false,
): string {
  return `${italic ? 'italic ' : ''}${weight} ${sizePx}px "Inter", sans-serif`;
}

describe('createFontTableMeasureContextFactory', () => {
  it('measures glyph advances, line metrics, variable weight and kerning from the supplied face', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 16);
    const regular = context.measureText('Hello world').width;
    // Real Inter at opsz 16: 84.484375. The 0.6em estimate this replaces says 105.6.
    expect(regular).toBeCloseTo(84.4844, 3);
    const metrics = context.measureText('Hg');
    expect(metrics.fontBoundingBoxAscent).toBeCloseTo(15.5, 3);
    expect(metrics.fontBoundingBoxDescent).toBeCloseTo(3.859375, 3);

    context.font = productionFontString(700, 16);
    const bold = context.measureText('Hello world').width;
    // Only a 400 face is supplied; 700 comes from Inter's wght axis.
    expect(bold).toBeCloseTo(87.5547, 3);
    expect(bold).toBeGreaterThan(regular);

    context.font = productionFontString(400, 32);
    expect(context.measureText('AVATAR').width).toBeCloseTo(110.8906, 2);
  });

  it('prepares a face once per content hash, across contexts AND factories', () => {
    const before = preparedFaceCount();
    // Two separate factories: this is what per-request environment construction does.
    for (const factory of [
      createFontTableMeasureContextFactory(faces()),
      createFontTableMeasureContextFactory(faces()),
    ]) {
      for (let index = 0; index < 25; index += 1) {
        const context = factory();
        context.font = productionFontString(400, 16);
        context.measureText('Hello world');
      }
    }
    // Width equality would pass with no cache at all; only the preparation count can fail.
    expect(preparedFaceCount() - before).toBeLessThanOrEqual(1);
  });

  it('sizes the opsz axis to the font size within the face range, as render-core and browsers do', () => {
    // Explicit HarfBuzz instance of the same face: the reference for each size.
    const face = new hb.Face(new hb.Blob(new Uint8Array(interBytes).buffer), 0);
    const atInstance = (text: string, sizePx: number, opsz: number) => {
      const font = new hb.Font(face);
      font.setScale(face.upem, face.upem);
      font.setVariations([
        new hb.Variation('wght', 400),
        new hb.Variation('opsz', opsz),
      ]);
      const buffer = new hb.Buffer();
      buffer.addText(text);
      buffer.guessSegmentProperties();
      hb.shape(font, buffer);
      let advance = 0;
      for (const position of buffer.getGlyphPositions())
        advance += position.xAdvance;
      return (advance / face.upem) * sizePx;
    };
    const text = 'The quick brown fox jumps over the lazy dog';
    // The axis is real for this face: its two ends differ by well over 5%.
    expect(atInstance(text, 32, 32)).toBeLessThan(
      atInstance(text, 32, 14) * 0.95,
    );

    const context = createFontTableMeasureContextFactory(faces())();
    for (const [sizePx, opsz] of [
      [12, 14], // below the axis: its minimum
      [20, 20],
      [20.1, 20], // quantized to a quarter unit, as render-core does
      [32, 32],
      [48, 32], // above the axis: its maximum
    ] as const) {
      context.font = productionFontString(400, sizePx);
      expect(context.measureText(text).width).toBeCloseTo(
        atInstance(text, sizePx, opsz),
        6,
      );
    }
  });

  it('resolves even empty text against the exact family and valid shorthand', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = '400 16px "Helvetica", sans-serif';
    expect(() => context.measureText('Hello')).toThrow(MissingFontFaceError);

    context.font = productionFontString(400, 16);
    expect(context.measureText('').width).toBe(0);
    context.font = '400 16px "Helvetica", sans-serif';
    expect(() => context.measureText('')).toThrow(MissingFontFaceError);

    // fontFamilyWithFallback('Lexend Deca') === '"Lexend Deca", "Inter", sans-serif'
    context.font = '400 16px "Lexend Deca", "Inter", sans-serif';
    expect(() => context.measureText('Hello')).toThrow(MissingFontFaceError);

    context.font = 'not a font';
    expect(() => context.measureText('Hello')).toThrow(MissingFontFaceError);
  });

  it('rejects bytes that are not a usable font instead of measuring them', () => {
    const context = createFontTableMeasureContextFactory([
      {
        cacheKey: 'sentinel',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: Uint8Array.from([70, 48, 4, 0]),
      },
    ])();
    context.font = productionFontString(400, 16);
    // These sentinel bytes measure 88px through HarfBuzz's nominal advance: a
    // fabricated number 3% from the truth. It must not be returned.
    expect(() => context.measureText('Hello world')).toThrow(
      UnusableFontFaceError,
    );
  });
});
