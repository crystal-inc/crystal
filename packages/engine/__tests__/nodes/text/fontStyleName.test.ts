import { describe, expect, it } from 'vitest';
import {
  parseFontStyleName,
  parseFontWeightName,
} from '../../../src/nodes/text/fontStyleName';

describe('parseFontWeightName', () => {
  it.each([
    ['600', 600],
    ['Bold', 700],
    ['Semi Bold', 600],
    ['SemiBold', 600],
    ['semi-bold', 600],
    ['extra_light', 200],
    ['Book', 400],
  ])('%s -> %d', (name, weight) => {
    expect(parseFontWeightName(name)).toBe(weight);
  });

  it('refuses empty and unknown names', () => {
    expect(parseFontWeightName('')).toBeNull();
    expect(parseFontWeightName('Condensed')).toBeNull();
  });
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
    ['Condensed', 400, false],
    ['', 400, false],
  ])('%j -> weight %d, italic %s', (style, weight, italic) => {
    expect(parseFontStyleName(style)).toEqual({ weight, italic });
  });
});
