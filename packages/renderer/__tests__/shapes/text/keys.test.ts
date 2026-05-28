import { describe, expect, it } from 'vitest';
import {
  msdfBitmapCacheKey,
  msdfBitmapCacheKeyFromFamily,
  msdfBitmapFontFamily,
  parseMsdfBitmapFontFamily,
} from '../../../src/shapes/text/keys';

describe('MSDF bitmap key strings (shapes/text/keys.ts)', () => {
  describe('msdfBitmapFontFamily — convention A', () => {
    it('builds the canonical family string', () => {
      expect(msdfBitmapFontFamily('Inter', 400, false)).toBe('Inter-400-normal-MSDF');
      expect(msdfBitmapFontFamily('Inter', 700, true)).toBe('Inter-700-italic-MSDF');
    });
  });

  describe('msdfBitmapCacheKey / msdfBitmapCacheKeyFromFamily — convention B', () => {
    it('appends -bitmap to the family string', () => {
      expect(msdfBitmapCacheKey('Inter', 400, false)).toBe('Inter-400-normal-MSDF-bitmap');
      expect(msdfBitmapCacheKey('Inter', 700, true)).toBe('Inter-700-italic-MSDF-bitmap');
    });

    it('the tuple form equals the family form fed through the family builder', () => {
      const fromTuple = msdfBitmapCacheKey('Roboto', 500, true);
      const fromFamily = msdfBitmapCacheKeyFromFamily(msdfBitmapFontFamily('Roboto', 500, true));
      expect(fromTuple).toBe(fromFamily);
    });
  });

  describe('parseMsdfBitmapFontFamily — convention C (inverse of A)', () => {
    // The forward builder (A) and the inverse parser (C) MUST round-trip, or
    // a SILENT PixiJS Cache miss results.
    const cases: ReadonlyArray<{ family: string; weight: number; italic: boolean }> = [
      { family: 'Inter', weight: 400, italic: false },
      { family: 'Inter', weight: 700, italic: true },
      { family: 'Roboto', weight: 100, italic: false },
      { family: 'Roboto', weight: 900, italic: true },
      // Family names containing a space.
      { family: 'Noto Sans', weight: 400, italic: false },
      // Family names containing a hyphen — the parse regex is END-anchored on
      // `-\d+-(normal|italic)-MSDF$`, so a hyphen in the family round-trips.
      { family: 'PT-Sans', weight: 700, italic: true },
      { family: 'Helvetica-Neue-LT', weight: 300, italic: false },
    ];

    it.each(cases)('round-trips %j', ({ family, weight, italic }) => {
      const built = msdfBitmapFontFamily(family, weight, italic);
      expect(parseMsdfBitmapFontFamily(built)).toEqual({ family, weight, italic });
    });

    it('falls back to documented defaults on a non-matching string', () => {
      // No `-weight-slant-MSDF` tail: family is returned verbatim, weight 400,
      // italic false (preserves the prior deriveCss* behavior).
      expect(parseMsdfBitmapFontFamily('NotAMsdfName')).toEqual({
        family: 'NotAMsdfName',
        weight: 400,
        italic: false,
      });
    });
  });
});
