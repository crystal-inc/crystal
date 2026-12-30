import { describe, expect, it } from 'vitest';
import { parseBackground, splitCssList } from '../src/css-paints';

describe('CSS backgrounds', () => {
  it('reports a gradient sized to a tile of its box instead of stretching it over the box', () => {
    const white = 'linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))';
    const corner =
      'radial-gradient(circle at top left, transparent 12px, rgb(255, 255, 255) 12px)';
    const tray = parseBackground(
      `${corner}, ${white}, ${white}`,
      '12px 12px, 100% 6px, 6px 100%',
      200,
      100,
    );
    expect(tray.fills).toHaveLength(0);
    expect(tray.unsupported).toHaveLength(3);
    // a size that resolves to the whole box is the box
    for (const size of ['auto', '100% 100%', '200px 100px', '100%'])
      expect(parseBackground(white, size, 200, 100)).toMatchObject({
        fills: [{ type: 'linear-gradient' }],
        unsupported: [],
      });
  });
  it('keeps commas and parentheses inside quoted SVG URLs intact', () => {
    const url = `url("data:image/svg+xml,<svg><g filter='url(#a)'></g></svg>")`;
    expect(
      splitCssList(`${url}, linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255))`),
    ).toHaveLength(2);
    expect(parseBackground(url, 'cover', 100, 100).fills[0]).toMatchObject({
      type: 'image',
      assetId: "data:image/svg+xml,<svg><g filter='url(#a)'></g></svg>",
    });
  });
  it('keeps CSS paint order and editable diagonal gradient geometry', () => {
    const { fills } = parseBackground(
      'linear-gradient(45deg, red 0%, blue 100%), url("photo.png")',
      'auto, cover',
      200,
      100,
    );
    expect(fills.map((f) => f.type)).toEqual(['image', 'linear-gradient']);
    const g = fills[1];
    if (g?.type !== 'linear-gradient') throw new Error('gradient missing');
    expect(g.stops.map((s) => s.position)).toEqual([0, 1]);
    expect(g.transform).toHaveLength(6);
    const t = g.transform!;
    expect(t[0] + t[1] + t[2]).toBeCloseTo(2 / 3);
  });
  it('supports multi-position stops and interpolates unspecified positions', () => {
    const g = parseBackground(
      'linear-gradient(to right, red 10% 20%, green, blue 80%)',
      'auto',
      100,
      100,
    ).fills[0];
    if (g?.type !== 'linear-gradient') throw new Error('gradient missing');
    expect(g.stops.map((s) => s.position)).toEqual([0.1, 0.2, 0.5, 0.8]);
  });
  it('preserves radial geometry and reports unsupported gradients', () => {
    const g = parseBackground(
      'radial-gradient(circle closest-side at 25% 50%, white, black)',
      'auto',
      200,
      100,
    ).fills[0];
    expect(g).toMatchObject({
      type: 'radial-gradient',
      center: { x: 0.25, y: 0.5 },
      radius: { x: 0.25, y: 0.5 },
    });
    expect(
      parseBackground(
        'radial-gradient(60% 40% at 70% 20%, white, black)',
        'auto',
        200,
        100,
      ).fills[0],
    ).toMatchObject({ radius: { x: 0.6, y: 0.4 } });
    expect(
      parseBackground('conic-gradient(red, blue)', 'auto', 100, 100)
        .unsupported,
    ).toHaveLength(1);
  });
});
