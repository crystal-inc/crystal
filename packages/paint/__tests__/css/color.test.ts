import { describe, expect, it } from 'vitest';
import { hexToRgba } from '../../src/conversions/hex';
import { parseCssColor, printCssColor } from '../../src/css';

function read(text: string) {
  const result = parseCssColor(text);
  if (!result.ok) throw new Error(`${text}: ${JSON.stringify(result.errors)}`);
  return result;
}

describe('parseCssColor', () => {
  it.each([
    ['#f00', { r: 1, g: 0, b: 0, a: 1 }],
    ['#f008', { r: 1, g: 0, b: 0, a: 0x88 / 255 }],
    ['#FF0000', { r: 1, g: 0, b: 0, a: 1 }],
    ['#ff000080', { r: 1, g: 0, b: 0, a: 0x80 / 255 }],
    ['rgb(255 0 0)', { r: 1, g: 0, b: 0, a: 1 }],
    ['rgb(255, 0, 0, 0.5)', { r: 1, g: 0, b: 0, a: 0.5 }],
    ['rgba(0 0 255 / 25%)', { r: 0, g: 0, b: 1, a: 0.25 }],
    ['hsl(120deg 100% 50%)', { r: 0, g: 1, b: 0, a: 1 }],
    ['hwb(240 0% 0%)', { r: 0, g: 0, b: 1, a: 1 }],
    ['color(srgb 0.5 0.25 1 / 0.5)', { r: 0.5, g: 0.25, b: 1, a: 0.5 }],
    ['rebeccapurple', { r: 0.4, g: 0.2, b: 0.6, a: 1 }],
    ['transparent', { r: 0, g: 0, b: 0, a: 0 }],
  ])('reads %s', (text, expected) => {
    expect(read(text).value).toEqual(expected);
    expect(read(text).notes).toEqual([]);
  });

  it('reads a converted colour at full precision', () => {
    const { r, g, b, a } = read('oklch(1 0 0)').value;
    for (const channel of [r, g, b]) expect(channel).toBeCloseTo(1, 12);
    expect(a).toBe(1);
  });

  it('keeps full precision: a hex reads as the .crystal v1 reader stores it', () => {
    // Rounding to 4 decimals is the text format's job, not the codec's: the
    // same text must give the same model on every path.
    expect(read('#121212').value).toEqual(hexToRgba('#121212'));
    expect(read('#0b1020').value).toEqual({
      r: 11 / 255,
      g: 16 / 255,
      b: 32 / 255,
      a: 1,
    });
  });

  it('clips a colour outside sRGB and says so', () => {
    const result = read('color(display-p3 1 0 0)');
    expect(result.value).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(result.notes).toEqual([{ message: 'converted out of sRGB gamut' }]);
  });

  it.each(['nope', '', '#ggg', 'rgb(1, 2', 'red blue'])(
    'reports %j as expected <color>',
    (text) => {
      const result = parseCssColor(text);
      expect(result).toEqual({
        ok: false,
        errors: [{ expected: '<color>', got: text.trim() }],
      });
    },
  );

  it('explains currentColor', () => {
    expect(parseCssColor('currentColor')).toEqual({
      ok: false,
      errors: [
        {
          expected: '<color>',
          got: 'currentColor',
          hint: 'currentColor has no value here; write the colour itself',
        },
      ],
    });
  });
});

describe('printCssColor', () => {
  it('prints hex when hex reads back exactly', () => {
    expect(printCssColor(read('#0B1020').value)).toBe('#0b1020');
    expect(printCssColor({ r: 1, g: 0, b: 0, a: 1 })).toBe('#ff0000');
    expect(printCssColor({ r: 1, g: 0, b: 0, a: 0 })).toBe('#ff000000');
  });

  it('prints color(srgb …) when hex would change the value', () => {
    expect(printCssColor({ r: 0.5, g: 0.25, b: 1, a: 0.85 })).toBe(
      'color(srgb 0.5 0.25 1 / 0.85)',
    );
    expect(printCssColor({ r: 0.1234, g: 0, b: 0, a: 1 })).toBe(
      'color(srgb 0.1234 0 0)',
    );
  });

  it('refuses values the model would not hold', () => {
    expect(printCssColor({ r: 1.5, g: 0, b: 0, a: 1 })).toBeNull();
    expect(printCssColor({ r: 0.123456, g: 0, b: 0, a: 1 })).toBeNull();
  });

  it('an 8-digit hex alpha round-trips at full precision', () => {
    const value = read('#8CA6F7D9').value;
    expect(value.a).toBe(217 / 255);
    expect(printCssColor(value)).toBe('#8ca6f7d9');
  });

  it('prints a 4-decimal colour as color(srgb …), since its hex twin is another value', () => {
    expect(printCssColor({ r: 0.0706, g: 0.0706, b: 0.0706, a: 1 })).toBe(
      'color(srgb 0.0706 0.0706 0.0706)',
    );
  });
});
