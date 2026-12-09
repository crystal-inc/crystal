import { describe, expect, it } from 'vitest';
import {
  createCatalogFontResolver,
  firstFontFamily,
} from '../../src/web-import/fontFamily';

describe('web import font resolution', () => {
  it('chooses the first available CSS stack family in catalogue casing', () => {
    const resolve = createCatalogFontResolver([
      'Inter',
      'Roboto',
      'Playfair Display',
    ]);
    expect(resolve('"roboto", Arial, sans-serif')).toBe('Roboto');
    expect(
      resolve('-apple-system, BlinkMacSystemFont, "Playfair Display"'),
    ).toBe('Playfair Display');
    expect(resolve('Comic Sans MS, cursive')).toBe('Inter');
    expect(resolve(null)).toBe('Inter');
    expect(createCatalogFontResolver([], 'Lora')('Roboto')).toBe('Lora');
  });

  it('keeps the first named family when no catalogue is supplied', () => {
    expect(firstFontFamily("'Work Sans', serif")).toBe('Work Sans');
    expect(firstFontFamily('  ')).toBe('Inter');
  });
});
