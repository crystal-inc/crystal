import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PDF_FALLBACK_FONTS,
  PDF_FALLBACK_FONTS_VERSION,
} from '@/shared/file-preview/renderers/pdf/pdfFallbackFonts';

const engineRequire = createRequire(
  createRequire(resolve(import.meta.dirname, '../../../package.json')).resolve(
    '@embedpdf/engines',
  ),
);

describe('PDF fallback fonts', () => {
  it.each(['jp', 'kr', 'sc', 'tc', 'arabic', 'hebrew', 'latin'])(
    'pins the %s CDN files to the font release the engine depends on',
    (family) => {
      const entry = engineRequire.resolve(`@embedpdf/fonts-${family}`);
      const manifest = resolve(
        entry.slice(0, entry.lastIndexOf(`/fonts-${family}/`)),
        `fonts-${family}/package.json`,
      );
      const installed = JSON.parse(readFileSync(manifest, 'utf8')) as {
        name: string;
        version: string;
      };
      expect(installed.name).toBe(`@embedpdf/fonts-${family}`);
      expect(installed.version).toBe(PDF_FALLBACK_FONTS_VERSION);
    },
  );

  it('fetches every fallback font from a pinned, immutable CDN URL', () => {
    const urls = Object.values(PDF_FALLBACK_FONTS.fonts).flatMap((entry) =>
      typeof entry === 'string'
        ? [entry]
        : (Array.isArray(entry) ? entry : [entry]).map((font) => font.url),
    );
    expect(urls.length).toBeGreaterThan(0);
    const pinned = PDF_FALLBACK_FONTS_VERSION.replaceAll('.', '\\.');
    for (const url of urls)
      expect(url).toMatch(
        new RegExp(
          `^https://cdn\\.jsdelivr\\.net/npm/@embedpdf/fonts-[a-z]+@${pinned}/fonts/`,
        ),
      );
  });
});
