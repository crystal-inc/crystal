import { describe, it, expect } from 'vitest';
import { glazeConverter } from '../../../src/convert/glaze';
import {
  solid,
  linearGradient,
  radialGradient,
  imageFill,
  type LinearGradient,
  type RadialGradient,
  type Solid,
} from '../../../src/paint';
import { stroke, type Stroke } from '../../../src/stroke';
import { Unavailable } from '../../../src/errors';
import type { GlazePaint, GlazeStroke } from '../../../src/backends/glaze/surface';

/** neutral → glaze → neutral, one hop each way. */
const rt = (p: Parameters<typeof glazeConverter.paintToHost>[0]) =>
  glazeConverter.paintToNeutral(glazeConverter.paintToHost(p).value);

describe('glazeConverter round-trip (paintToNeutral ∘ paintToHost)', () => {
  it('reports host: glaze', () => {
    expect(glazeConverter.host).toBe('glaze');
  });

  describe('solids — exact for clean hexes', () => {
    it.each(['#ff0000', '#00000080'])('%s round-trips unchanged', (hex) => {
      const p = solid(hex);
      expect(rt(p)).toEqual<Solid>(p);
    });
  });

  describe('linear gradients — angle-based, exact both ways (no float drift)', () => {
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

    it.each(cases)('angle $angle round-trips exactly', (p) => {
      // glaze is angle-based (no endpoint matrix), so the WHOLE object survives
      // exactly — colours, positions, AND the angle (no float tolerance needed).
      expect(rt(p)).toEqual<LinearGradient>(p);
    });

    it('a 2×3 transform (rotation/shear) round-trips 1:1 — glaze carries it natively', () => {
      const p = linearGradient({
        angle: 0,
        stops: [
          { color: '#ff0000', position: 0 },
          { color: '#0000ff', position: 1 },
        ],
        transform: [0.8, 0.2, 0.05, -0.15, 0.9, 0.1],
      });
      expect(rt(p)).toEqual<LinearGradient>(p);
    });
  });

  describe('radial gradients — native, exact both ways', () => {
    it('a bare radial (stops only) round-trips exactly', () => {
      const p = radialGradient({
        stops: [
          { color: '#ff0000', position: 0 },
          { color: '#0000ff', position: 1 },
        ],
      });
      expect(rt(p)).toEqual<RadialGradient>(p);
    });

    it('a radial with center + radius round-trips exactly', () => {
      const p = radialGradient({
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.25 },
        stops: [
          { color: '#00000080', position: 0 },
          { color: '#ffffff', position: 1 },
        ],
      });
      expect(rt(p)).toEqual<RadialGradient>(p);
    });

    it('a radial with a 2×3 transform round-trips 1:1', () => {
      const p = radialGradient({
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
        stops: [
          { color: '#ff0000', position: 0 },
          { color: '#0000ff', position: 1 },
        ],
        transform: [1, 0, 0, 0, 1, 0],
      });
      expect(rt(p)).toEqual<RadialGradient>(p);
    });
  });

  it('round-trips a canonical image fill including crop and adjustments', () => {
    const paint = imageFill({
      imageHash: 'sha256:abc',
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

describe('paintToNeutral — never-silent degrade for glaze-native kinds with no neutral shape', () => {
  // The glaze-native GlazePaint union faithfully mirrors @repo/paint (so an engine
  // Fill is assignable straight into a GlazeFill at the host boundary — no cast),
  // but the NEUTRAL SDK paint deliberately omits angular / diamond. Reading one
  // of those paints back to neutral MUST throw a typed Unavailable
  // (the never-silent read degrade), never drop the fill or fabricate a paint.
  const stops = [
    { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
    { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
  ];
  const cases: GlazePaint[] = [
    { type: 'angular-gradient', center: { x: 0.5, y: 0.5 }, angle: 90, stops },
    { type: 'diamond-gradient', center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 }, stops },
  ];

  it.each(cases)('paintToNeutral throws Unavailable for a $type glaze paint', (p) => {
    expect(() => glazeConverter.paintToNeutral(p)).toThrow(Unavailable);
  });
});

describe('glazeConverter stroke round-trip (the FIRST real one — not a throw)', () => {
  it('a solid-paint stroke round-trips exactly', () => {
    const s = stroke({ color: '#00ff00', width: 2, align: 'inside', opacity: 1 });
    const back = glazeConverter.strokeToNeutral(glazeConverter.strokeToHost(s).value);
    expect(back).toEqual<Stroke>(s);
  });

  it('carries a stroke with an alpha color + fractional opacity through both channels', () => {
    const s = stroke({ color: '#11223380', width: 4, align: 'outside', opacity: 0.5 });
    const back = glazeConverter.strokeToNeutral(glazeConverter.strokeToHost(s).value);
    expect(back).toEqual<Stroke>(s);
  });

  it('carries a DASHED stroke (pattern + cap + phase) 1:1 — glaze is native', () => {
    const s = stroke({
      color: '#000000',
      width: 2,
      align: 'center',
      opacity: 1,
      dashPattern: [8, 4],
      dashCap: 'round',
      dashPhase: 1,
    });
    const back = glazeConverter.strokeToNeutral(glazeConverter.strokeToHost(s).value);
    expect(back).toEqual<Stroke>(s);
  });

  it('a solid (no-dash) stroke stays solid — no dash fields leak onto the host or neutral', () => {
    const gs = glazeConverter.strokeToHost(stroke({ color: '#ff0000', width: 1 })).value;
    expect(gs.dashPattern).toBeUndefined();
    expect(glazeConverter.strokeToNeutral(gs).dashPattern).toBeUndefined();
  });

  it('strokeToHost yields a native glaze stroke (solid paint, visible, opaque default)', () => {
    const gs = glazeConverter.strokeToHost(stroke({ color: '#ff0000', width: 1 })).value;
    expect(gs).toEqual<GlazeStroke>({
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      width: 1,
      position: 'center', // align omitted → glaze default
      opacity: 1, // opacity omitted → 1
      visible: true,
    });
  });

  it('strokeToNeutral throws Unavailable for a gradient-paint glaze stroke (no neutral shape)', () => {
    const gradientStroke: GlazeStroke = {
      paint: {
        type: 'linear-gradient',
        angle: 45,
        stops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
      width: 3,
      position: 'center',
      opacity: 1,
      visible: true,
    };
    expect(() => glazeConverter.strokeToNeutral(gradientStroke)).toThrow(Unavailable);
  });
});

describe('glazeConverter per-side stroke width (native — maps both directions, no degrade)', () => {
  it('a genuine per-side stroke round-trips exactly (distinct sides preserved)', () => {
    const s = stroke({ color: '#00ff00', width: 8, align: 'outside', opacity: 1, perSideWidth: { top: 2, right: 4, bottom: 6, left: 8 } });
    const back = glazeConverter.strokeToNeutral(glazeConverter.strokeToHost(s).value);
    expect(back).toEqual<Stroke>(s);
  });

  it('strokeToHost carries the per-side widths onto the glaze stroke when per-side', () => {
    const gs = glazeConverter.strokeToHost(stroke({ color: '#000000', width: 4, perSideWidth: { top: 1, right: 2, bottom: 3, left: 4 } })).value;
    expect(gs.perSideWidth).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
    expect(glazeConverter.strokeToHost(stroke({ color: '#000000', width: 4, perSideWidth: { top: 1, right: 2, bottom: 3, left: 4 } })).degrades).toEqual([]);
  });

  it('a uniform stroke gains NO per-side field on the host (byte-stable uniform)', () => {
    const gs = glazeConverter.strokeToHost(stroke({ color: '#ff0000', width: 1 })).value;
    expect(gs.perSideWidth).toBeUndefined();
    expect(glazeConverter.strokeToNeutral(gs).perSideWidth).toBeUndefined();
  });

  it('an all-equal per-side glaze stroke reads back as a scalar width only (collapse rule)', () => {
    const gs = glazeConverter.strokeToHost(stroke({ color: '#000000', width: 3, perSideWidth: { top: 3, right: 3, bottom: 3, left: 3 } })).value;
    expect(glazeConverter.strokeToNeutral(gs).perSideWidth).toBeUndefined();
  });
});
