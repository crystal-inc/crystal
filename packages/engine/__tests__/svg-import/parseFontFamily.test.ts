import { describe, it, expect } from 'vitest';
import { parseFontFamily } from '../../src/svg-import/parseFontFamily';

describe('parseFontFamily', () => {
  it('returns the fallback for empty / undefined input', () => {
    expect(parseFontFamily(undefined, 'Inter')).toBe('Inter');
    expect(parseFontFamily('', 'Inter')).toBe('Inter');
    expect(parseFontFamily('  ', 'Inter')).toBe('Inter');
    expect(parseFontFamily(',,', 'Inter')).toBe('Inter');
  });

  it('returns a single bare family unchanged', () => {
    expect(parseFontFamily('Inter', 'Fallback')).toBe('Inter');
  });

  it('strips double quotes around the family', () => {
    expect(parseFontFamily('"Bebas Neue"', 'Fallback')).toBe('Bebas Neue');
  });

  it('strips single quotes around the family', () => {
    expect(parseFontFamily("'Bebas Neue'", 'Fallback')).toBe('Bebas Neue');
  });

  it('picks the first family from a comma list', () => {
    expect(parseFontFamily('Inter, Arial, Helvetica', 'Fallback')).toBe('Inter');
  });

  it('skips CSS generic fallbacks in favour of a real family later in the list', () => {
    // Some exporters put the generic first by mistake — designer's intent is the
    // named font, not the browser fallback.
    expect(parseFontFamily('sans-serif, "Bebas Neue"', 'Fallback')).toBe('Bebas Neue');
  });

  it('skips trailing generic fallbacks', () => {
    expect(parseFontFamily('"Custom Font", Arial, sans-serif', 'Fallback')).toBe('Custom Font');
  });

  it('returns the generic when the entire list is generic', () => {
    // No real font in the list → honour the designer's intent (they explicitly
    // wrote a generic). Downstream font resolver will then fail to load it and
    // fall back to Inter, which mirrors browser behaviour.
    expect(parseFontFamily('serif', 'Inter')).toBe('serif');
    expect(parseFontFamily('sans-serif, monospace', 'Inter')).toBe('sans-serif');
  });

  it('case-insensitive generic detection', () => {
    expect(parseFontFamily('SANS-SERIF, "Bebas Neue"', 'Fallback')).toBe('Bebas Neue');
  });

  it('handles whitespace around commas', () => {
    expect(parseFontFamily('  "Bebas Neue"  ,   sans-serif  ', 'Fallback')).toBe('Bebas Neue');
  });

  it('handles modern generics (system-ui, ui-monospace, ...)', () => {
    expect(parseFontFamily('system-ui, "Inter"', 'Fallback')).toBe('Inter');
    expect(parseFontFamily('ui-monospace, "Fira Code"', 'Fallback')).toBe('Fira Code');
  });

  it('preserves multi-word names that have no surrounding quotes', () => {
    // CSS spec requires quotes for multi-word names, but some exports omit them.
    // We treat the comma as the only separator.
    expect(parseFontFamily('Bebas Neue', 'Fallback')).toBe('Bebas Neue');
  });
});
