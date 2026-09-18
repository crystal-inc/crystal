import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    resolve(process.cwd(), '../render-core/src/text/text_fonts/Inter-Regular.ttf'),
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
function productionFontString(weight: number, sizePx: number, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${sizePx}px "Inter", sans-serif`;
}

describe('createFontTableMeasureContextFactory', () => {
  it('measures real glyph advances from the production font string', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 16);
    // Real Inter: 85.40625. The 0.6em estimate this replaces says 105.6.
    expect(context.measureText('Hello world').width).toBeCloseTo(85.4063, 3);
  });

  it('exposes deterministic vertical metrics from the supplied font table', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 16);
    const metrics = context.measureText('Hg');

    expect(metrics.fontBoundingBoxAscent).toBeCloseTo(15.5, 3);
    expect(metrics.fontBoundingBoxDescent).toBeCloseTo(3.859375, 3);
  });

  it('measures a family whose fallback list names Inter second', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    // fontFamilyWithFallback('Lexend Deca') === '"Lexend Deca", "Inter", sans-serif'
    context.font = '400 16px "Lexend Deca", "Inter", sans-serif';
    expect(() => context.measureText('Hello')).toThrow(MissingFontFaceError);
  });

  it('reads weight from the variable axis, not from the matched face', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 16);
    const regular = context.measureText('Hello world').width;
    context.font = productionFontString(700, 16);
    const bold = context.measureText('Hello world').width;
    // Only a 400 face is supplied; 700 comes from Inter's wght axis.
    expect(bold).toBeCloseTo(88.1406, 3);
    expect(bold).toBeGreaterThan(regular);
  });

  it('applies kerning rather than summing isolated advances', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 32);
    expect(context.measureText('AVATAR').width).toBeCloseTo(119.75, 2);
  });

  it('prepares a face once per content hash, across contexts AND factories', () => {
    const before = preparedFaceCount();
    // Two separate factories — this is what per-request environment construction does.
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

  it('measures an empty string as zero only when the face resolves', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = productionFontString(400, 16);
    expect(context.measureText('').width).toBe(0);
    context.font = '400 16px "Helvetica", sans-serif';
    expect(() => context.measureText('')).toThrow(MissingFontFaceError);
  });

  it('throws rather than estimating when the family is absent', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = '400 16px "Helvetica", sans-serif';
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
    // These sentinel bytes measure 88px through HarfBuzz's nominal advance — a
    // fabricated number 3% from the truth. It must not be returned.
    expect(() => context.measureText('Hello world')).toThrow(UnusableFontFaceError);
  });

  it('rejects a malformed font shorthand instead of guessing', () => {
    const context = createFontTableMeasureContextFactory(faces())();
    context.font = 'not a font';
    expect(() => context.measureText('Hello')).toThrow(MissingFontFaceError);
  });
});
