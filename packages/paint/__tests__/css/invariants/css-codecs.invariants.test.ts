/**
 * Plan properties for the CSS value codecs.
 *
 * P3, shorthand ≡ model: whatever a printer emits reads back to exactly the
 *   value it printed, and the printers emit for every value CSS can state;
 *   equivalent CSS spellings lower to the same model value.
 * P5, fuzz: no input makes a reader throw; it returns a value or structured
 *   diagnostics (`expected` / `got`). A value holds only finite numbers, and
 *   a gradient at least two stops.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  parseCssColor,
  parseCssEffect,
  parseCssEffects,
  parseCssFillLayer,
  parseCssFills,
  parseCssGradient,
  printCssColor,
  printCssEffect,
  printCssFills,
  printCssGradient,
  type CssParseResult,
} from '../../../src/css';
import { hexToRgba } from '../../../src/conversions/hex';
import { cssDegreesFromModelAngle } from '../../../src/gradientAngle';
import { isFiniteModelValue, sameModelValue } from '../../../src/css/exact';
import {
  byteColor,
  cssEffect,
  cssFill,
  cssLikeText,
  cssShapedGradient,
  grid,
  modelColor,
} from './_arbitraries';

function value<T>(result: CssParseResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

describe('P3: a printed shorthand reads back to the model value', () => {
  it.prop([modelColor])('every model colour prints, exactly', (color) => {
    const text = printCssColor(color);
    expect(text).not.toBeNull();
    expect(value(parseCssColor(text!))).toEqual(color);
  });

  it.prop([cssShapedGradient])(
    'every CSS-shaped gradient prints, exactly',
    (paint) => {
      const text = printCssGradient(paint);
      expect(text).not.toBeNull();
      expect(sameModelValue(value(parseCssGradient(text!)), paint)).toBe(true);
    },
  );

  it.prop([fc.array(cssFill, { maxLength: 4 })])(
    'every fill list of colours and CSS-shaped gradients prints, exactly',
    (fills) => {
      const text = printCssFills(fills);
      expect(text).not.toBeNull();
      expect(sameModelValue(value(parseCssFills(text!)), fills)).toBe(true);
    },
  );

  it.prop([cssEffect])('every shadow and blur prints, exactly', (effect) => {
    const text = printCssEffect(effect);
    expect(text).not.toBeNull();
    expect(sameModelValue(value(parseCssEffect(text!)), effect)).toBe(true);
  });
});

describe('P3: equivalent CSS lowers to the same model value', () => {
  it.prop([byteColor, fc.integer({ min: 0, max: 255 })])(
    'hex, rgb(), legacy rgba() and color(srgb) spell the same colour',
    ({ r, g, b }, alpha) => {
      const hex = `#${[r, g, b, alpha].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
      const canonical = value(parseCssColor(hex));
      const a = alpha / 255;
      for (const text of [
        `rgb(${r} ${g} ${b} / ${a})`,
        `rgba(${r}, ${g}, ${b}, ${a})`,
        `color(srgb ${r / 255} ${g / 255} ${b / 255} / ${a})`,
      ]) {
        expect(value(parseCssColor(text))).toEqual(canonical);
      }
    },
  );

  it.prop([
    fc.constantFrom(
      'top',
      'right',
      'bottom',
      'left',
      'top right',
      'right bottom',
      'bottom left',
      'left top',
    ),
  ])('a side or corner keyword equals its CSS degrees', (side) => {
    // CSS degrees, the inspector's Angle field: 0 = to top, clockwise.
    const degrees = {
      top: 0,
      right: 90,
      bottom: 180,
      left: 270,
      'top right': 45,
      'right bottom': 135,
      'bottom left': 225,
      'left top': 315,
    }[side]!;
    const swapped = side.split(' ').reverse().join(' ');
    const expected = value(
      parseCssGradient(`linear-gradient(${degrees}deg, red, blue)`),
    );
    for (const text of [
      `linear-gradient(to ${side}, red, blue)`,
      `linear-gradient(to ${swapped}, red, blue)`,
      `linear-gradient(${degrees / 360}turn, red 0%, blue 100%)`,
    ]) {
      expect(value(parseCssGradient(text))).toEqual(expected);
    }
  });

  it.prop([fc.integer({ min: 2, max: 6 })])(
    'omitted stop positions equal the evenly spaced explicit ones',
    (count) => {
      const colors = ['red', 'lime', 'blue', 'white', 'black', 'gray'].slice(
        0,
        count,
      );
      const implicit = `linear-gradient(${colors.join(', ')})`;
      const explicit = `linear-gradient(${colors
        .map((c, i) => `${c} ${(i / (count - 1)) * 100}%`)
        .join(', ')})`;
      expect(value(parseCssGradient(implicit))).toEqual(
        value(parseCssGradient(explicit)),
      );
    },
  );
});

describe('P3: the text means what the inspector shows', () => {
  it.prop([grid(0, 359.9999)])(
    'a linear angle is the Angle field, with no transform',
    (degrees) => {
      const paint = value(
        parseCssGradient(`linear-gradient(${degrees}deg, red, blue)`),
      );
      expect(paint.type).toBe('linear-gradient');
      expect('transform' in paint).toBe(false);
      expect(
        cssDegreesFromModelAngle(
          'linear-gradient',
          (paint as { angle: number }).angle,
        ),
      ).toBe(degrees);
    },
  );

  it.prop([grid(0, 359.9999)])(
    'a conic from angle is the Angle field',
    (degrees) => {
      const paint = value(
        parseCssGradient(`conic-gradient(from ${degrees}deg, red, blue)`),
      );
      expect(paint.type).toBe('angular-gradient');
      expect(
        cssDegreesFromModelAngle(
          'angular-gradient',
          (paint as { angle: number }).angle,
        ),
      ).toBe(degrees);
    },
  );

  it.prop([byteColor, fc.integer({ min: 0, max: 255 })])(
    'a hex colour reads as the .crystal v1 hex reader stores it',
    ({ r, g, b }, alpha) => {
      const hex = `#${[r, g, b, alpha].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
      expect(value(parseCssColor(hex))).toEqual(hexToRgba(hex));
    },
  );

  it.prop([grid(0, 500), fc.constantFrom('blur', 'backdrop-blur')])(
    'blur(n) is the Blur field n',
    (n, name) => {
      expect(value(parseCssEffect(`${name}(${n}px)`))).toMatchObject({
        radius: n,
      });
    },
  );

  it.prop([grid(-500, 500), grid(-500, 500), grid(0, 500), grid(-500, 500)])(
    'shadow lengths are the X, Y, Blur and Spread fields',
    (x, y, blur, spread) => {
      expect(
        value(parseCssEffect(`${x}px ${y}px ${blur}px ${spread}px red`)),
      ).toMatchObject({ offset: { x, y }, radius: blur, spread });
    },
  );
});

describe('P5: readers never throw', () => {
  const readers = [
    parseCssColor,
    (t: string) => parseCssGradient(t),
    (t: string) => parseCssGradient(`linear-gradient(${t})`),
    (t: string) =>
      parseCssGradient(`radial-gradient(${t})`, {
        box: { width: 100, height: 40 },
      }),
    (t: string) => parseCssGradient(`conic-gradient(${t})`),
    (t: string) => parseCssFillLayer(t),
    (t: string) => parseCssFills(t),
    parseCssEffect,
    parseCssEffects,
  ];

  it.prop([fc.oneof(cssLikeText, fc.string({ maxLength: 40 }))], {
    numRuns: 500,
  })('any text yields a value or structured diagnostics', (text) => {
    for (const read of readers) {
      const result = read(text);
      if (result.ok) {
        expect(isFiniteModelValue(result.value)).toBe(true);
        const stops = (result.value as { stops?: unknown[] }).stops;
        if (stops) expect(stops.length).toBeGreaterThanOrEqual(2);
        continue;
      }
      expect(result.errors.length).toBeGreaterThan(0);
      for (const error of result.errors) {
        expect(typeof error.expected).toBe('string');
        expect(error.expected).not.toBe('');
        expect(typeof error.got).toBe('string');
      }
    }
  });
});
