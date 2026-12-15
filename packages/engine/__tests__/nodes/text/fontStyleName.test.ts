import { describe, expect, it } from 'vitest';
import {
  parseFontStyleName,
  parseFontWeightName,
} from '../../../src/nodes/text/fontStyleName';

describe('parseFontWeightName', () => {
  it.each([
    ['600', 600],
    ['  -600  ', -600],
    ['5000e-1', 500],
    ['Bold', 700],
    ['Semi Bold', 600],
    ['SemiBold', 600],
    ['semi-bold', 600],
    ['extra_light', 200],
    ['Book', 400],
  ])('%s -> %d', (name, weight) => {
    expect(parseFontWeightName(name)).toBe(weight);
  });

  it.each(['', ' \t ', 'Condensed', '600 - 100', '6_00', '6 00'])(
    'refuses %j as a weight literal',
    (name) => {
      expect(parseFontWeightName(name)).toBeNull();
    },
  );
});

describe('parseFontStyleName', () => {
  it.each([
    ['Regular', 400, false],
    ['Italic', 400, true],
    ['Semi Bold', 600, false],
    ['SemiBold', 600, false],
    ['Extra Bold', 800, false],
    ['ExtraBold', 800, false],
    ['Extra Light', 200, false],
    ['ExtraLight Italic', 200, true],
    ['Semi Bold Italic', 600, true],
    ['Bold Oblique', 700, true],
    ['Bold Condensed', 700, false],
    ['600 Italic', 600, true],
    ['5000e-1 Oblique', 500, true],
    ['Condensed', 400, false],
    ['', 400, false],
  ])('%j -> weight %d, italic %s', (style, weight, italic) => {
    expect(parseFontStyleName(style)).toEqual({ weight, italic });
  });
});
