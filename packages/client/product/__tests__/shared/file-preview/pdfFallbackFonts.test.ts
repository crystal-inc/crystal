import { describe, expect, it } from 'vitest';
import {
  PDF_FALLBACK_FONTS,
  PDF_FALLBACK_FONTS_VERSION,
  pdfFallbackScriptsFor,
} from '@/shared/file-preview/renderers/pdf/pdfFallbackFonts';

describe('PDF fallback fonts', () => {
  it('fetches every fallback font from a pinned, immutable CDN URL', () => {
    const fonts = Object.values(PDF_FALLBACK_FONTS).flat();
    expect(fonts.length).toBeGreaterThan(0);
    const pinned = PDF_FALLBACK_FONTS_VERSION.replaceAll('.', '\\.');
    for (const font of fonts)
      expect(font.url).toMatch(
        new RegExp(
          `^https://cdn\\.jsdelivr\\.net/npm/@embedpdf/fonts-[a-z]+@${pinned}/fonts/[A-Za-z-]+\\.(otf|ttf)$`,
        ),
      );
    expect(new Set(fonts.map((font) => font.key)).size).toBe(fonts.length);
  });

  it('keeps the 2.x coverage: CJK in each regional font, and Latin, Greek and Cyrillic', () => {
    expect(Object.keys(PDF_FALLBACK_FONTS).sort()).toEqual([
      'jp',
      'kr',
      'latin',
      'sc',
      'tc',
    ]);
    for (const fonts of Object.values(PDF_FALLBACK_FONTS)) {
      expect(fonts.some((font) => font.weight === 400 && !font.italic)).toBe(
        true,
      );
      expect(fonts.some((font) => font.weight === 700 && !font.italic)).toBe(
        true,
      );
    }
  });

  it('fetches nothing when no character is missing', () => {
    expect(pdfFallbackScriptsFor([])).toEqual([]);
  });

  it('tries the regional font a script needs before the shared ideographs', () => {
    expect(pdfFallbackScriptsFor(['か', '漢'])[0]).toBe('jp');
    expect(pdfFallbackScriptsFor(['한', '漢'])[0]).toBe('kr');
    expect(pdfFallbackScriptsFor(['汉'])).toEqual(['sc', 'tc', 'jp', 'kr']);
    expect(pdfFallbackScriptsFor(['。'])).toEqual(['sc', 'tc', 'jp', 'kr']);
  });

  it('fills Latin, Greek and Cyrillic from the Latin font only', () => {
    expect(pdfFallbackScriptsFor(['Ж', 'ω', 'ő'])).toEqual(['latin']);
    expect(pdfFallbackScriptsFor(['ア'])).toEqual(['jp']);
  });
});
