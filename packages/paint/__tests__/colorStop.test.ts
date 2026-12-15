import { describe, expect, it } from 'vitest';
import { normalizeColorStops } from '../src/colorStop';

const red = { r: 1, g: 0, b: 0, a: 1 };
const blue = { r: 0, g: 0, b: 1, a: 1 };

describe('normalizeColorStops', () => {
  it('orders, clamps and identifies stops the way the snapshot requires', () => {
    let next = 0;
    const stops = normalizeColorStops(
      [
        { id: 'end', position: 2, color: blue },
        { position: -1, color: { r: 1.2, g: -0.1, b: 0, a: 1.5 } },
        { position: Number.NaN, color: red },
      ],
      () => `generated-${next++}`,
    );
    expect(stops).toEqual([
      { id: 'generated-0', position: 0, color: red },
      { id: 'generated-1', position: 0, color: red },
      { id: 'end', position: 1, color: blue },
    ]);
  });

  it('keeps equal positions in their written order and drops extra keys', () => {
    const stops = normalizeColorStops([
      { id: 'a', position: 0.5, color: red, extra: true } as never,
      { id: 'b', position: 0.5, color: blue },
    ]);
    expect(stops.map((stop) => stop.id)).toEqual(['a', 'b']);
    expect(Object.keys(stops[0]!)).toEqual(['id', 'position', 'color']);
  });
});
