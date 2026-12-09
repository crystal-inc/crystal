import { describe, it, expect } from 'vitest';
import {
  isSvgFile,
  isImageFile,
  isImageMime,
  isRasterImageFile,
  looksLikeSvgMarkup,
  SVG_MIME,
} from '../../src/utils/fileType';

function file(name: string, type: string): File {
  return new File([''], name, { type });
}

describe('file image types', () => {
  it('distinguishes vector, raster, and untyped files', () => {
    const cases = [
      { name: 'icon', mime: SVG_MIME, svg: true, image: true, raster: false },
      { name: 'icon.svg', mime: '', svg: true, image: false, raster: false },
      { name: 'icon.SVG', mime: '', svg: true, image: false, raster: false },
      {
        name: 'photo.png',
        mime: 'image/png',
        svg: false,
        image: true,
        raster: true,
      },
      {
        name: 'photo.jpg',
        mime: 'image/jpeg',
        svg: false,
        image: true,
        raster: true,
      },
      {
        name: 'photo.webp',
        mime: 'image/webp',
        svg: false,
        image: true,
        raster: true,
      },
    ];

    for (const { name, mime, svg, image, raster } of cases) {
      const input = file(name, mime);
      expect(isSvgFile(input), name).toBe(svg);
      expect(isImageFile(input), name).toBe(image);
      expect(isRasterImageFile(input), name).toBe(raster);
    }
  });

  it('accepts image MIME strings and rejects missing or other MIME types', () => {
    expect(isImageMime('image/png')).toBe(true);
    expect(isImageMime('image/svg+xml')).toBe(true);
    expect(isImageMime('image/jpeg')).toBe(true);
    expect(isImageMime('text/plain')).toBe(false);
    expect(isImageMime('')).toBe(false);
    expect(isImageMime(undefined)).toBe(false);
    expect(isImageMime(null)).toBe(false);
  });
});

describe('looksLikeSvgMarkup', () => {
  it('accepts a bare root and tolerates leading whitespace or a BOM', () => {
    expect(looksLikeSvgMarkup('<svg>')).toBe(true);
    expect(looksLikeSvgMarkup('   \n  <svg/>')).toBe(true);
    expect(looksLikeSvgMarkup('\uFEFF<svg/>')).toBe(true);
  });

  it('accepts XML declaration before the root', () => {
    // Inkscape / Illustrator default save format.
    expect(looksLikeSvgMarkup('<?xml version="1.0"?><svg/>')).toBe(true);
    expect(
      looksLikeSvgMarkup('<?xml version="1.0" encoding="UTF-8"?>\n<svg/>'),
    ).toBe(true);
  });

  it('accepts a DOCTYPE with or without an XML declaration', () => {
    expect(looksLikeSvgMarkup('<!DOCTYPE svg>\n<svg/>')).toBe(true);
    expect(
      looksLikeSvgMarkup(
        '\uFEFF<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "..." "...">\n  <svg xmlns="..."></svg>',
      ),
    ).toBe(true);
  });

  it('rejects look-alike tag names', () => {
    // <svg must be followed by whitespace, `>`, or `/` — `<svgfoo>` isn't SVG.
    expect(looksLikeSvgMarkup('<svgfoo>')).toBe(false);
  });
});
