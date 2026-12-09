/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import { figmaConverter, type FigmaStroke } from '../../../src/convert/figma';
import { stroke, type Stroke } from '../../../src/stroke';
import { Unavailable } from '../../../src/errors';

/** neutral → figma → neutral, one hop each way (through the converter's stroke members). */
const rt = (s: Stroke) =>
  figmaConverter.strokeToNeutral(figmaConverter.strokeToHost(s).value);

describe('figmaConverter stroke round-trip (strokeToNeutral ∘ strokeToHost)', () => {
  it('a solid stroke round-trips exactly (opaque hex, no separate opacity)', () => {
    // Figma folds a stroke's alpha into the SOLID paint's opacity; an opaque
    // 6-digit hex therefore survives verbatim (no `opacity` field either side).
    const s = stroke({ color: '#00ff00', width: 2, align: 'inside' });
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it.each(['inside', 'outside', 'center'] as const)(
    'align "%s" round-trips 1:1',
    (align) => {
      const s = stroke({ color: '#123456', width: 3, align });
      expect(rt(s)).toEqual<Stroke>(s);
    },
  );

  it('carries an 8-digit hex alpha through the SOLID paint opacity, exact both ways', () => {
    // Mirrors the figma solid-paint round-trip (`#00000080`): the alpha folds into
    // paint.opacity and reads back as the same `#rrggbbaa` (no separate opacity field).
    const s = stroke({ color: '#11223380', width: 4, align: 'outside' });
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it('carries a DASHED stroke (pattern + cap) 1:1 — figma dashPattern + strokeCap map', () => {
    const s = stroke({
      color: '#000000',
      width: 2,
      align: 'center',
      dashPattern: [8, 4],
      dashCap: 'round',
    });
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it('a solid (no-dash) stroke stays solid — no dash fields leak onto the host or neutral', () => {
    const fs = figmaConverter.strokeToHost(
      stroke({ color: '#ff0000', width: 1 }),
    ).value;
    expect(fs.dashPattern).toBeUndefined();
    expect(fs.cap).toBeUndefined();
    expect(figmaConverter.strokeToNeutral(fs).dashPattern).toBeUndefined();
  });

  it('strokeToHost yields a native figma stroke (SOLID paint, weight, CENTER default align)', () => {
    const fs = figmaConverter.strokeToHost(
      stroke({ color: '#ff0000', width: 1 }),
    ).value;
    expect(fs.weight).toBe(1);
    expect(fs.align).toBe('CENTER'); // align omitted → figma default
    expect(fs.paint.type).toBe('SOLID');
    if (fs.paint.type !== 'SOLID') throw new Error('expected SOLID');
    expect(fs.paint.color).toEqual({ r: 1, g: 0, b: 0 });
    expect(fs.paint.opacity).toBe(1);
  });

  it('folds a separate stroke opacity into the figma SOLID paint opacity', () => {
    const fs = figmaConverter.strokeToHost(
      stroke({ color: '#000000', width: 1, opacity: 0.5 }),
    ).value;
    if (fs.paint.type !== 'SOLID') throw new Error('expected SOLID');
    expect(fs.paint.opacity).toBeCloseTo(0.5, 5);
    // Read back: figma has no separate stroke opacity, so it folds into the hex alpha.
    expect(figmaConverter.strokeToNeutral(fs).color).toBe('#00000080');
  });
});

describe('figmaConverter per-side stroke width (individual strokeTop/Right/Bottom/LeftWeight)', () => {
  it('a genuine per-side stroke round-trips exactly (distinct sides preserved)', () => {
    const s = stroke({
      color: '#123456',
      width: 5,
      align: 'inside',
      perSideWidth: { top: 1, right: 2, bottom: 3, left: 5 },
    });
    expect(rt(s)).toEqual<Stroke>(s);
  });

  it('strokeToHost lands the four individual weights when per-side', () => {
    const fs = figmaConverter.strokeToHost(
      stroke({
        color: '#000000',
        width: 4,
        perSideWidth: { top: 1, right: 2, bottom: 3, left: 4 },
      }),
    ).value;
    expect(fs.perSideWeight).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
  });

  it('a uniform stroke gains NO per-side weight on the host (no spurious per-side)', () => {
    const fs = figmaConverter.strokeToHost(
      stroke({ color: '#000000', width: 2 }),
    ).value;
    expect(fs.perSideWeight).toBeUndefined();
  });

  it('an all-equal per-side stroke reads back as a scalar width only (collapseStrokeWeight rule)', () => {
    // Host carries the four weights, but reading back collapses all-equal → scalar,
    // so no spurious perSideWidth surfaces on the neutral side.
    const fs = figmaConverter.strokeToHost(
      stroke({
        color: '#000000',
        width: 3,
        perSideWidth: { top: 3, right: 3, bottom: 3, left: 3 },
      }),
    ).value;
    expect(figmaConverter.strokeToNeutral(fs).perSideWidth).toBeUndefined();
  });

  it('reads figma individual weights into neutral perSideWidth when the four differ', () => {
    const fs: FigmaStroke = {
      paint: { type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1 },
      weight: 4,
      align: 'CENTER',
      perSideWeight: { top: 1, right: 2, bottom: 3, left: 4 },
    };
    expect(figmaConverter.strokeToNeutral(fs).perSideWidth).toEqual({
      top: 1,
      right: 2,
      bottom: 3,
      left: 4,
    });
  });
});

describe('figmaConverter stroke — never-silent loud degrade', () => {
  it('strokeToNeutral throws Unavailable for a gradient-paint figma stroke (no neutral shape)', () => {
    // The neutral Stroke is SOLID-color only; a figma stroke painted with a gradient
    // has no neutral representation → typed Unavailable, never a dropped/faked stroke.
    const gradientStroke: FigmaStroke = {
      paint: {
        type: 'GRADIENT_LINEAR',
        gradientTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
        gradientStops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
      weight: 3,
      align: 'CENTER',
    };
    expect(() => figmaConverter.strokeToNeutral(gradientStroke)).toThrow(
      Unavailable,
    );
  });

  it('strokeToHost throws Unavailable for a non-zero dashPhase (figma strokes carry no phase)', () => {
    // Figma's dashPattern is a bare number[] with no phase/offset, so a non-zero
    // neutral dashPhase cannot round-trip → loud degrade rather than a silent drop.
    const s = stroke({
      color: '#000000',
      width: 1,
      dashPattern: [4, 4],
      dashPhase: 2,
    });
    expect(() => figmaConverter.strokeToHost(s)).toThrow(Unavailable);
  });

  it('a zero (or absent) dashPhase is the figma default — no throw', () => {
    const s = stroke({
      color: '#000000',
      width: 1,
      dashPattern: [4, 4],
      dashPhase: 0,
    });
    expect(() => figmaConverter.strokeToHost(s)).not.toThrow();
  });
});
