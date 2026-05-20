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

describe('isSvgFile', () => {
  it('matches by MIME', () => {
    expect(isSvgFile(file('icon.svg', SVG_MIME))).toBe(true);
  });

  it('matches by extension when MIME is empty (Finder drag often omits MIME)', () => {
    expect(isSvgFile(file('icon.svg', ''))).toBe(true);
  });

  it('matches uppercase extension', () => {
    expect(isSvgFile(file('icon.SVG', ''))).toBe(true);
  });

  it('rejects raster image MIME', () => {
    expect(isSvgFile(file('photo.png', 'image/png'))).toBe(false);
  });

  it('rejects non-image entirely', () => {
    expect(isSvgFile(file('notes.txt', 'text/plain'))).toBe(false);
  });
});

describe('isImageMime', () => {
  it('matches image/* MIMEs', () => {
    expect(isImageMime('image/png')).toBe(true);
    expect(isImageMime('image/svg+xml')).toBe(true);
    expect(isImageMime('image/jpeg')).toBe(true);
  });

  it('rejects non-image MIMEs', () => {
    expect(isImageMime('text/plain')).toBe(false);
    expect(isImageMime('application/pdf')).toBe(false);
  });

  it('rejects empty / nullish / non-string values', () => {
    expect(isImageMime('')).toBe(false);
    expect(isImageMime(undefined)).toBe(false);
    expect(isImageMime(null)).toBe(false);
  });
});

describe('isImageFile', () => {
  it('matches any image/* MIME, including SVG', () => {
    expect(isImageFile(file('a.png', 'image/png'))).toBe(true);
    expect(isImageFile(file('a.jpg', 'image/jpeg'))).toBe(true);
    expect(isImageFile(file('a.svg', SVG_MIME))).toBe(true);
  });

  it('rejects non-image types', () => {
    expect(isImageFile(file('a.txt', 'text/plain'))).toBe(false);
    expect(isImageFile(file('a.pdf', 'application/pdf'))).toBe(false);
  });

  it('rejects empty MIME even with `.svg` name (would be SVG via isSvgFile, not isImageFile)', () => {
    expect(isImageFile(file('icon.svg', ''))).toBe(false);
  });
});

describe('isRasterImageFile', () => {
  it('true for png / jpeg / webp', () => {
    expect(isRasterImageFile(file('a.png', 'image/png'))).toBe(true);
    expect(isRasterImageFile(file('a.jpg', 'image/jpeg'))).toBe(true);
    expect(isRasterImageFile(file('a.webp', 'image/webp'))).toBe(true);
  });

  it('false for SVG (image but vector)', () => {
    expect(isRasterImageFile(file('a.svg', SVG_MIME))).toBe(false);
    expect(isRasterImageFile(file('a.svg', ''))).toBe(false);
  });
});

describe('looksLikeSvgMarkup', () => {
  it('accepts plain `<svg …>` start', () => {
    expect(looksLikeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(true);
  });

  it('tolerates leading whitespace', () => {
    expect(looksLikeSvgMarkup('   \n  <svg/>')).toBe(true);
  });

  it('tolerates UTF-8 BOM (some editors prefix it)', () => {
    expect(looksLikeSvgMarkup('\uFEFF<svg/>')).toBe(true);
  });

  it('accepts XML declaration before the root', () => {
    // Inkscape / Illustrator default save format.
    expect(looksLikeSvgMarkup('<?xml version="1.0"?><svg/>')).toBe(true);
    expect(looksLikeSvgMarkup('<?xml version="1.0" encoding="UTF-8"?>\n<svg/>')).toBe(true);
  });

  it('accepts DOCTYPE before the root', () => {
    expect(looksLikeSvgMarkup('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "...">\n<svg/>')).toBe(true);
  });

  it('accepts XML declaration + DOCTYPE + whitespace combo', () => {
    expect(
      looksLikeSvgMarkup(
        '\uFEFF<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "..." "...">\n  <svg xmlns="..."></svg>',
      ),
    ).toBe(true);
  });

  it('accepts both `<svg>` and `<svg ...>` and self-closing variants', () => {
    expect(looksLikeSvgMarkup('<svg>')).toBe(true);
    expect(looksLikeSvgMarkup('<svg viewBox="0 0 1 1">')).toBe(true);
    expect(looksLikeSvgMarkup('<svg/>')).toBe(true);
    expect(looksLikeSvgMarkup('<svg\n  xmlns="...">')).toBe(true);
  });

  it('rejects HTML / non-SVG content', () => {
    expect(looksLikeSvgMarkup('<html><body>…')).toBe(false);
    expect(looksLikeSvgMarkup('plain text')).toBe(false);
    expect(looksLikeSvgMarkup('')).toBe(false);
  });

  it('rejects look-alike tag names', () => {
    // <svg must be followed by whitespace, `>`, or `/` — `<svgfoo>` isn't SVG.
    expect(looksLikeSvgMarkup('<svgfoo>')).toBe(false);
    expect(looksLikeSvgMarkup('<svgical>')).toBe(false);
  });
});
