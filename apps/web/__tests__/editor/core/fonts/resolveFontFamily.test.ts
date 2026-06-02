import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IMPORT_FONT_FAMILY,
  resolveAvailableFontFamily,
} from '@/features/editor/core/fonts/resolveFontFamily';

describe('resolveAvailableFontFamily', () => {
  it('keeps a family the app ships (exact match)', () => {
    expect(resolveAvailableFontFamily('Roboto')).toBe('Roboto');
    expect(resolveAvailableFontFamily('Playfair Display')).toBe('Playfair Display');
  });

  it('matches case-insensitively but returns the catalog casing', () => {
    expect(resolveAvailableFontFamily('roboto')).toBe('Roboto');
    expect(resolveAvailableFontFamily('PLAYFAIR DISPLAY')).toBe('Playfair Display');
  });

  it('falls back to Inter for a font the app does not ship', () => {
    expect(resolveAvailableFontFamily('Helvetica Neue')).toBe(DEFAULT_IMPORT_FONT_FAMILY);
    expect(resolveAvailableFontFamily('Comic Sans MS')).toBe(DEFAULT_IMPORT_FONT_FAMILY);
  });

  it('falls back to Inter for a system-font / generic-keyword stack', () => {
    expect(
      resolveAvailableFontFamily(
        '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      ),
    ).toBe('Inter');
    expect(resolveAvailableFontFamily('serif')).toBe('Inter');
  });

  it('picks the first available family in a CSS stack', () => {
    // System font first, then a font we ship -> we keep the shipped one.
    expect(resolveAvailableFontFamily('Helvetica, Roboto, sans-serif')).toBe('Roboto');
    // Quotes + whitespace around names are stripped before matching.
    expect(resolveAvailableFontFamily('"Open Sans", Arial')).toBe('Open Sans');
  });

  it('falls back to Inter for empty / nullish input', () => {
    expect(resolveAvailableFontFamily('')).toBe('Inter');
    expect(resolveAvailableFontFamily('   ')).toBe('Inter');
    expect(resolveAvailableFontFamily(null)).toBe('Inter');
    expect(resolveAvailableFontFamily(undefined)).toBe('Inter');
  });

  it('returns Inter unchanged when Inter is requested', () => {
    expect(resolveAvailableFontFamily('Inter')).toBe('Inter');
  });
});
