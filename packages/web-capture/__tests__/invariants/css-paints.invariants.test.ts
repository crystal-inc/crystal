import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { parseBackground, splitCssList } from '../../src/css-paints';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';

it.prop([
  fc.integer({ min: -1080, max: 1080 }),
  fc.integer({ min: 1, max: 4096 }),
  fc.integer({ min: 1, max: 20000 }),
  fc.array(fc.integer({ min: -200, max: 200 }), {
    minLength: 2,
    maxLength: 10,
  }),
])(
  'gradient fixup produces finite geometry and ordered stops accepted by the import contract',
  (angle, width, height, positions) => {
    const css = `linear-gradient(${angle}deg, ${positions.map((p, i) => `${i % 2 ? 'blue' : 'red'} ${p}%`).join(', ')})`;
    const fill = parseBackground(css, 'auto', width, height).fills[0];
    expect(fill?.type).toBe('linear-gradient');
    if (fill?.type !== 'linear-gradient') throw new Error('missing gradient');
    expect(fill.transform!.every(Number.isFinite)).toBe(true);
    expect(
      fill.stops.every(
        (s, i) =>
          s.position >= 0 &&
          s.position <= 1 &&
          (i === 0 || s.position >= fill.stops[i - 1]!.position),
      ),
    ).toBe(true);
    expect(() =>
      WebImportLayerTreeSchema.parse({
        root: {
          kind: 'rect',
          name: 'gradient',
          rect: { x: 0, y: 0, width, height },
          fills: [fill],
        },
      }),
    ).not.toThrow();
  },
);

it.prop([
  fc.array(fc.constantFrom(',', '(', ')', '#a', '<svg>', 'x'), {
    maxLength: 50,
  }),
])('quoted URL punctuation never splits background layers', (parts) => {
  const url = `url("data:image/svg+xml,${parts.join('')}")`;
  expect(splitCssList(`${url}, linear-gradient(red, blue)`)).toEqual([
    url,
    'linear-gradient(red, blue)',
  ]);
});
