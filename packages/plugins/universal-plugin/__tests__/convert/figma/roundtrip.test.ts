import { describe, it, expect } from 'vitest';
import { figmaConverter } from '../../../src/convert/figma';
import {
  solid,
  linearGradient,
  radialGradient,
  imageFill,
  type LinearGradient,
  type Solid,
} from '../../../src/paint';
import { Unavailable } from '../../../src/errors';

/** neutral → figma → neutral, one hop each way. */
const rt = (p: Parameters<typeof figmaConverter.paintToHost>[0]) =>
  figmaConverter.paintToNeutral(figmaConverter.paintToHost(p).value);

describe('figmaConverter round-trip (paintToNeutral ∘ paintToHost)', () => {
  it('reports host: figma', () => {
    expect(figmaConverter.host).toBe('figma');
  });

  describe('solids — exact for clean hexes', () => {
    it.each(['#ff0000', '#00ff00', '#00000080'])(
      '%s round-trips unchanged',
      (hex) => {
        const p = solid(hex);
        // Solids carry no float angle → the whole neutral object survives exactly.
        expect(rt(p)).toEqual<Solid>(p);
      },
    );
  });

  describe('linear gradients — colours exact, angle tolerant', () => {
    const cases: LinearGradient[] = [
      linearGradient({
        angle: 0,
        stops: [
          { color: '#000000', position: 0 },
          { color: '#ffffff', position: 1 },
        ],
      }),
      linearGradient({
        angle: 90,
        stops: [
          { color: '#112233', position: 0 },
          { color: '#445566', position: 0.5 },
          { color: '#778899', position: 1 },
        ],
      }),
      linearGradient({
        angle: 270,
        stops: [
          { color: '#abcdef', position: 0 },
          { color: '#123456', position: 1 },
        ],
      }),
    ];

    it.each(cases)('angle $angle round-trips', (p) => {
      const back = rt(p);
      expect(back.type).toBe('linear-gradient');
      if (back.type !== 'linear-gradient')
        throw new Error('expected linear-gradient');
      // Colours + positions are exact for clean hexes.
      expect(back.stops).toEqual(p.stops);
      // Angle survives a box-edge transform round-trip within float tolerance.
      expect(back.angle).toBeCloseTo(p.angle, 1);
    });
  });

  describe('radial gradients — documented outbound-only asymmetry', () => {
    it('paintToHost throws Unavailable (Figma cannot emit a faithful radial)', () => {
      expect(() =>
        figmaConverter.paintToHost(
          radialGradient({ stops: [{ color: '#f00', position: 0 }] }),
        ),
      ).toThrow(Unavailable);
    });
  });

  it('round-trips image hash, scale, crop, tile, and adjustments without loss', () => {
    const paint = imageFill({
      imageHash: 'figma-image-hash',
      scaleMode: 'crop',
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
      adjustments: {
        exposure: 0.2,
        contrast: -0.1,
        saturation: 0.3,
        temperature: 0.1,
        tint: -0.2,
        highlights: 0.4,
        shadows: -0.5,
      },
    });
    expect(rt(paint)).toEqual(paint);
  });
});
