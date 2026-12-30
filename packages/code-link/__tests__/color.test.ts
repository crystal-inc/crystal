import { describe, expect, it } from 'vitest';
import { cssHex } from '../src/color';

describe('cssHex', () => {
  it.each([
    ['#1238', '#11223388'],
    ['#112233FF', '#112233'],
    ['rgb(17, 34, 51)', '#112233'],
    ['rgba(17, 34, 51, 0.5)', '#11223380'],
    ['rgb(17 34 51 / 50%)', '#11223380'],
    // how a browser answers for a colour written this way
    ['oklch(0.551 0.027 264.364)', '#6a7282'],
    ['oklab(0 0 0 / 0.5)', '#00000080'],
    ['oklch(1 0 none)', '#ffffff'],
    ['lab(100 0 0)', '#ffffff'],
    ['lch(0 0 0)', '#000000'],
    ['hsl(0 100% 50%)', '#ff0000'],
    ['color(srgb 0.2 0.4 0.6)', '#336699'],
    // what a screen of sRGB has no colour for is cut off channel by channel
    ['color(display-p3 0 1 0)', '#00ff00'],
  ])('reads %s as %s', (css, hex) => {
    expect(cssHex(css)).toBe(hex);
  });

  // a text of a page may be the name of a colour, and a reference is no value yet
  it.each([
    'Tan',
    'red',
    'transparent',
    'currentcolor',
    '#12345',
    '{color.accent}',
    'var(--color-gray-500)',
    'linear-gradient(red, blue)',
    'oklch(wide)',
    '',
    16,
    undefined,
  ])('reads no colour out of %s', (css) => {
    expect(cssHex(css)).toBeNull();
  });
});
