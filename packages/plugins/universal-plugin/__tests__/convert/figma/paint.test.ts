import { describe, it, expect } from 'vitest';
import { convertPaintToFigma } from '../../../src/convert/figma/paint';
import { solid, linearGradient, radialGradient } from '../../../src/paint';
import { Unavailable } from '../../../src/errors';

describe('convertPaintToFigma', () => {
  describe('solid', () => {
    it('maps an opaque solid to SOLID with opacity 1', () => {
      expect(convertPaintToFigma(solid('#ff0000'))).toEqual({
        type: 'SOLID',
        color: { r: 1, g: 0, b: 0 },
        opacity: 1,
      });
    });

    it("carries an 8-digit hex's alpha through as opacity", () => {
      const p = convertPaintToFigma(solid('#00000080'));
      expect(p.type).toBe('SOLID');
      if (p.type !== 'SOLID') throw new Error('expected SOLID');
      expect(p.color).toEqual({ r: 0, g: 0, b: 0 });
      expect(p.opacity).toBeCloseTo(0.5019, 3);
    });

    it('multiplies the paint-level opacity with the hex alpha', () => {
      const p = convertPaintToFigma(solid('#ff0000', 0.5));
      expect(p.type).toBe('SOLID');
      if (p.type !== 'SOLID') throw new Error('expected SOLID');
      expect(p.opacity).toBeCloseTo(0.5, 5);
    });
  });

  describe('linear-gradient', () => {
    it('maps stops to RGBA color-stops with a gradient transform', () => {
      const p = convertPaintToFigma(
        linearGradient({
          angle: 90,
          stops: [
            { color: '#000000', position: 0 },
            { color: '#ffffff', position: 1 },
          ],
        }),
      );
      expect(p.type).toBe('GRADIENT_LINEAR');
      if (p.type !== 'GRADIENT_LINEAR')
        throw new Error('expected GRADIENT_LINEAR');
      expect(p.gradientStops.length).toBe(2);
      const [s0, s1] = p.gradientStops;
      expect(s0!.position).toBeCloseTo(0);
      expect(s0!.color).toEqual({ r: 0, g: 0, b: 0, a: 1 });
      expect(s1!.position).toBeCloseTo(1);
      expect(s1!.color).toEqual({ r: 1, g: 1, b: 1, a: 1 });
      expect(p.gradientTransform).toBeDefined();
      expect(p.opacity).toBe(1);
    });

    it('reshapes a bearing 2×3 transform 1:1 to gradientTransform (not the angle path)', () => {
      const p = convertPaintToFigma(
        linearGradient({
          angle: 0, // ignored — the explicit transform wins
          stops: [
            { color: '#000000', position: 0 },
            { color: '#ffffff', position: 1 },
          ],
          transform: [0.8, 0.2, 0.05, -0.15, 0.9, 0.1],
        }),
      );
      if (p.type !== 'GRADIENT_LINEAR')
        throw new Error('expected GRADIENT_LINEAR');
      expect(p.gradientTransform).toEqual([
        [0.8, 0.2, 0.05],
        [-0.15, 0.9, 0.1],
      ]);
    });
  });

  describe('radial-gradient', () => {
    it('throws a typed Unavailable — not yet mapped to a Figma transform', () => {
      expect(() =>
        convertPaintToFigma(
          radialGradient({ stops: [{ color: '#f00', position: 0 }] }),
        ),
      ).toThrow(Unavailable);
    });
  });
});
