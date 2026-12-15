import { expect, it } from 'vitest';
import { cssToRgba } from '@repo/paint';
import { parseBackground } from '../src/css-paints';

const fade =
  'linear-gradient(to top in oklab, rgb(250,250,250) 0%, rgba(0,0,0,0) 100%)';
const white = { r: 250 / 255, g: 250 / 255, b: 250 / 255 };

function gradient(css: string, width = 160, height = 160) {
  const parsed = parseBackground(css, 'auto', width, height);
  expect(parsed.unsupported).toEqual([]);
  const fill = parsed.fills[0];
  if (fill?.type !== 'linear-gradient' && fill?.type !== 'radial-gradient')
    throw new Error('Expected editable gradient');
  return fill;
}

it('imports an opaque-to-transparent CSS fade without adding the invisible black color to the ramp', () => {
  expect(gradient(fade).stops).toEqual([
    { position: 0, color: { ...white, a: 1 } },
    { position: 1, color: { ...white, a: 0 } },
  ]);
});

it('preserves the color of a partially opaque neighbor at a leading transparent endpoint', () => {
  const color = { r: 16 / 255, g: 32 / 255, b: 48 / 255 };
  expect(
    gradient(
      'linear-gradient(to right, transparent 10%, rgba(16,32,48,.4) 90%)',
    ).stops,
  ).toEqual([
    { position: 0.1, color: { ...color, a: 0 } },
    { position: 0.9, color: { ...color, a: 0.4 } },
  ]);
  expect(
    gradient('radial-gradient(circle, rgba(16,32,48,.4), transparent)')
      .stops[1]!.color,
  ).toEqual({ ...color, a: 0 });
});

it('keeps interior transparent stops, opaque colors and all-transparent ramps authored by the source', () => {
  expect(
    gradient('linear-gradient(to right, red, transparent 50%, blue)').stops.map(
      (stop) => stop.color,
    ),
  ).toEqual([
    { r: 1, g: 0, b: 0, a: 1 },
    { r: 0, g: 0, b: 0, a: 0 },
    { r: 0, g: 0, b: 1, a: 1 },
  ]);
  expect(
    gradient(
      'linear-gradient(to right, rgba(255,0,0,0), rgba(0,0,255,0))',
    ).stops.map((stop) => stop.color),
  ).toEqual([
    { r: 1, g: 0, b: 0, a: 0 },
    { r: 0, g: 0, b: 1, a: 0 },
  ]);
  expect(cssToRgba('rgba(250,250,250,0)')).toEqual({ ...white, a: 0 });
});

it('retains hard-stop positions and unsupported interpolation diagnostics', () => {
  expect(
    gradient(
      'linear-gradient(to right, rgba(255,255,255,.16) 1px, transparent 1px)',
      200,
    ).stops,
  ).toEqual([
    { position: 0.005, color: { r: 1, g: 1, b: 1, a: 0.16 } },
    { position: 0.005, color: { r: 1, g: 1, b: 1, a: 0 } },
  ]);
  for (const css of [
    'linear-gradient(to right, red, 40%, blue)',
    'linear-gradient(in hsl shorter hue, red, blue)',
  ]) {
    expect(parseBackground(css, 'auto', 160, 160)).toMatchObject({
      fills: [],
      unsupported: [css],
    });
  }
});
