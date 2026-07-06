import { describe, it, expect } from 'vitest';
import { penpotConverter } from '../../../src/convert/penpot';
import {
  solid,
  linearGradient,
  radialGradient,
  type LinearGradient,
  type RadialGradient,
  type Solid,
} from '../../../src/paint';
import { Unavailable } from '../../../src/errors';

/** neutral → penpot → neutral, one hop each way. */
const rt = (p: Parameters<typeof penpotConverter.paintToHost>[0]) =>
  penpotConverter.paintToNeutral(penpotConverter.paintToHost(p));

describe('penpotConverter round-trip (paintToNeutral ∘ paintToHost)', () => {
  it('reports host: penpot', () => {
    expect(penpotConverter.host).toBe('penpot');
  });

  describe('solids — exact for clean hexes', () => {
    it.each(['#ff0000', '#00000080'])('%s round-trips unchanged', (hex) => {
      const p = solid(hex);
      expect(rt(p)).toEqual<Solid>(p);
    });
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
      if (back.type !== 'linear-gradient') throw new Error('expected linear-gradient');
      // Colours + positions are exact for clean hexes.
      expect(back.stops).toEqual(p.stops);
      // Angle survives the box-normalized endpoint round-trip within float tolerance.
      expect(back.angle).toBeCloseTo(p.angle, 1);
    });
  });

  describe('radial gradients — the native Penpot capability Figma lacks', () => {
    const cases: RadialGradient[] = [
      radialGradient({
        stops: [
          { color: '#ff0000', position: 0 },
          { color: '#0000ff', position: 1 },
        ],
      }),
      radialGradient({
        stops: [
          { color: '#112233', position: 0 },
          { color: '#445566', position: 0.5 },
          { color: '#778899', position: 1 },
        ],
      }),
    ];

    it.each(cases)('radial SURVIVES the round-trip (does not throw)', (p) => {
      const back = rt(p);
      // The headline assertion: radial stays radial — no Unavailable throw.
      expect(back.type).toBe('radial-gradient');
      if (back.type !== 'radial-gradient') throw new Error('expected radial-gradient');
      expect(back.stops).toEqual(p.stops);
      // Stops-only radial round-trips to an identical neutral object.
      expect(back).toEqual<RadialGradient>(p);
    });
  });

  describe('strokes — deferred, exist for totality', () => {
    it('strokeToHost throws Unavailable', () => {
      expect(() => penpotConverter.strokeToHost({ color: '#000000', width: 1 })).toThrow(Unavailable);
    });

    it('strokeToNeutral throws Unavailable', () => {
      expect(() => penpotConverter.strokeToNeutral(undefined)).toThrow(Unavailable);
    });
  });
});
