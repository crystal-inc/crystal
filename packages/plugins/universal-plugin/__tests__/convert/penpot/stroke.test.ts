import { describe, it, expect } from 'vitest';
import {
  penpotConverter,
  convertStrokeToPenpot,
  type PenpotHostStroke,
} from '../../../src/convert/penpot';
import { stroke, type Stroke } from '../../../src/stroke';
import { Unavailable } from '../../../src/errors';

/** neutral → penpot → neutral, one hop each way (through the converter's stroke members). */
const rt = (s: Stroke) =>
  penpotConverter.strokeToNeutral(penpotConverter.strokeToHost(s).value);

describe('penpotConverter stroke round-trip (strokeToNeutral ∘ strokeToHost)', () => {
  it('a solid stroke round-trips exactly (opaque hex, no separate opacity)', () => {
    const s = stroke({ color: '#00ff00', width: 2, align: 'inside' });
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it.each([
    ['inside', 'inner'],
    ['outside', 'outer'],
    ['center', 'center'],
  ] as const)(
    'align "%s" round-trips 1:1 (penpot "%s")',
    (align, penpotAlign) => {
      const s = stroke({ color: '#123456', width: 3, align });
      expect(convertStrokeToPenpot(s).value.strokeAlignment).toBe(penpotAlign);
      expect(rt(s)).toEqual<Stroke>(s);
    },
  );

  it('carries an 8-digit hex alpha through penpot strokeOpacity, exact both ways', () => {
    // #11223380 → strokeColor #112233 + strokeOpacity 0.5; reads back to the same hex.
    const s = stroke({ color: '#11223380', width: 4, align: 'outside' });
    const host = convertStrokeToPenpot(s).value;
    expect(host.strokeColor).toBe('#112233');
    expect(host.strokeOpacity).toBeCloseTo(0x80 / 255, 5); // 0x80 alpha = 128/255
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it('folds a separate stroke opacity into penpot strokeOpacity (folds to hex on read-back)', () => {
    const host = convertStrokeToPenpot(
      stroke({ color: '#000000', width: 1, opacity: 0.5 }),
    ).value;
    expect(host.strokeOpacity).toBeCloseTo(0.5, 5);
    // Penpot has one strokeOpacity, so read-back folds it into the hex alpha (like the paint reader).
    expect(penpotConverter.strokeToNeutral(host).color).toBe('#00000080');
  });

  it('carries a canonical DASHED stroke (pattern + cap) 1:1 via penpot strokeStyle + caps', () => {
    // [width*2, width] = [4, 2] is the canonical "dashed" preset for width 2 → no loss.
    const s = stroke({
      color: '#000000',
      width: 2,
      align: 'center',
      dashPattern: [4, 2],
      dashCap: 'round',
    });
    const out = convertStrokeToPenpot(s);
    expect(out.degrades).toEqual([]);
    expect(out.value.strokeStyle).toBe('dashed');
    expect(out.value.strokeCapStart).toBe('round');
    expect(out.value.strokeCapEnd).toBe('round');
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it('carries a canonical DOTTED stroke 1:1 via penpot strokeStyle, as round dots', () => {
    // [0, width*2] = [0, 4] is the canonical "dotted" preset for width 2 → no loss.
    // align:'center' is the default the converter always emits on read-back (mirrors figma).
    const s = stroke({
      color: '#000000',
      width: 2,
      align: 'center',
      dashPattern: [0, 4],
      dashCap: 'round',
    });
    const out = convertStrokeToPenpot(s);
    expect(out.degrades).toEqual([]);
    expect(out.value.strokeStyle).toBe('dotted');
    expect(rt(s)).toEqual<Stroke>(s);
    // Penpot's own dotted stroke names no caps; it still reads as round dots.
    expect(
      penpotConverter.strokeToNeutral({
        strokeColor: '#000000',
        strokeWidth: 2,
        strokeStyle: 'dotted',
      }).dashCap,
    ).toBe('round');
  });

  it('a solid (no-dash) stroke stays solid: no cap fields leak onto host or neutral', () => {
    const host = convertStrokeToPenpot(
      stroke({ color: '#ff0000', width: 1 }),
    ).value;
    expect(host.strokeStyle).toBe('solid');
    expect(host.strokeCapStart).toBeUndefined();
    expect(host.strokeCapEnd).toBeUndefined();
    expect(penpotConverter.strokeToNeutral(host).dashPattern).toBeUndefined();
  });

  it('strokeToHost yields a native penpot stroke (color, width, CENTER default alignment)', () => {
    const host = convertStrokeToPenpot(
      stroke({ color: '#ff0000', width: 1 }),
    ).value;
    expect(host.strokeWidth).toBe(1);
    expect(host.strokeAlignment).toBe('center'); // align omitted → penpot default
    expect(host.strokeColor).toBe('#ff0000');
    expect(host.strokeOpacity).toBe(1);
  });
});

describe('penpotConverter stroke: never-silent degrade (dash loss reported via degrades, structure LOUD)', () => {
  it('an arbitrary (non-preset) dash pattern degrades to the nearest strokeStyle and reports a strokeDash degrade', () => {
    const s = stroke({
      color: '#000000',
      width: 2,
      dashPattern: [13, 3, 7, 3],
    });
    const out = convertStrokeToPenpot(s);
    expect(out.value.strokeStyle).toBe('dashed'); // still renders as the nearest preset
    expect(out.degrades).toHaveLength(1); // ...but the interval loss is reported, never silent
    expect(out.degrades[0]).toMatchObject({ field: 'strokeDash' });
  });

  it('a non-zero dashPhase has no penpot representation → reports a strokeDash degrade (never silent)', () => {
    const s = stroke({
      color: '#000000',
      width: 2,
      dashPattern: [4, 2],
      dashPhase: 3,
    });
    // The pattern itself is the canonical preset, but the phase can't ride → reported loss.
    const out = convertStrokeToPenpot(s);
    expect(out.degrades).toHaveLength(1);
    expect(out.degrades[0]).toMatchObject({ field: 'strokeDash' });
  });

  it('strokeToNeutral throws Unavailable for a gradient-paint penpot stroke (no neutral shape)', () => {
    const gradientStroke: PenpotHostStroke = {
      strokeWidth: 3,
      strokeColorGradient: {
        type: 'linear',
        startX: 0,
        startY: 0.5,
        endX: 1,
        endY: 0.5,
        width: 1,
        stops: [
          { color: '#ff0000', opacity: 1, offset: 0 },
          { color: '#0000ff', opacity: 1, offset: 1 },
        ],
      },
    };
    expect(() => penpotConverter.strokeToNeutral(gradientStroke)).toThrow(
      Unavailable,
    );
  });

  it.each(['mixed', 'none', 'svg'] as const)(
    'strokeToNeutral throws Unavailable for penpot strokeStyle "%s" (no neutral shape)',
    (strokeStyle) => {
      const ps: PenpotHostStroke = {
        strokeColor: '#000000',
        strokeWidth: 2,
        strokeStyle,
      };
      expect(() => penpotConverter.strokeToNeutral(ps)).toThrow(Unavailable);
    },
  );

  it('strokeToNeutral throws Unavailable for an arrow/marker cap (no neutral cap)', () => {
    const ps: PenpotHostStroke = {
      strokeColor: '#000000',
      strokeWidth: 2,
      strokeStyle: 'dashed',
      strokeCapStart: 'triangle-arrow',
      strokeCapEnd: 'triangle-arrow',
    };
    expect(() => penpotConverter.strokeToNeutral(ps)).toThrow(Unavailable);
  });

  it('strokeToNeutral throws Unavailable for asymmetric start/end caps (neutral has one cap)', () => {
    const ps: PenpotHostStroke = {
      strokeColor: '#000000',
      strokeWidth: 2,
      strokeStyle: 'dashed',
      strokeCapStart: 'round',
      strokeCapEnd: 'square',
    };
    expect(() => penpotConverter.strokeToNeutral(ps)).toThrow(Unavailable);
  });

  it('strokeToNeutral throws Unavailable when the penpot stroke has neither a solid color nor a gradient', () => {
    const ps: PenpotHostStroke = { strokeWidth: 2 };
    expect(() => penpotConverter.strokeToNeutral(ps)).toThrow(Unavailable);
  });
});

describe('penpotConverter per-side stroke width: never-silent degrade (penpot has no individual widths)', () => {
  it('a per-side stroke collapses to a uniform max width AND reports a perSideStrokeWidth degrade', () => {
    const s = stroke({
      color: '#000000',
      width: 8,
      perSideWidth: { top: 2, right: 4, bottom: 6, left: 8 },
    });
    const out = convertStrokeToPenpot(s);
    // Uniform-max reduction (matches crystal's strokeScalarWidth: the max side).
    expect(out.value.strokeWidth).toBe(8);
    // ...and the loss is REPORTED, never a silent collapse.
    expect(out.degrades).toHaveLength(1);
    expect(out.degrades[0]).toMatchObject({
      field: 'perSideStrokeWidth',
      to: 8,
    });
    expect(out.degrades[0]!.from).toEqual({
      top: 2,
      right: 4,
      bottom: 6,
      left: 8,
    });
  });

  it('a uniform (no perSideWidth) stroke reports NO per-side degrade (no false positive)', () => {
    const out = convertStrokeToPenpot(stroke({ color: '#000000', width: 3 }));
    expect(out.value.strokeWidth).toBe(3);
    expect(
      out.degrades.filter((d) => d.field === 'perSideStrokeWidth'),
    ).toEqual([]);
  });

  it('an all-equal per-side stroke is NOT a degrade (equal sides are effectively uniform)', () => {
    const out = convertStrokeToPenpot(
      stroke({
        color: '#000000',
        width: 5,
        perSideWidth: { top: 5, right: 5, bottom: 5, left: 5 },
      }),
    );
    expect(out.value.strokeWidth).toBe(5);
    expect(
      out.degrades.filter((d) => d.field === 'perSideStrokeWidth'),
    ).toEqual([]);
  });
});
