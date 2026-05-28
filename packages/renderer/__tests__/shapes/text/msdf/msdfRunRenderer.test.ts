import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js so we don't need a real renderer for this unit test.
vi.mock('pixi.js', () => {
  class FakeBitmapText {
    constructor(public opts: any) {}
    x = 0;
    y = 0;
    tint = 0xffffff;
    alpha = 1;
    destroy = vi.fn();
  }
  // `Cache` is consulted by msdfRunRenderer's debug coverage probe — stub
  // with a `has` that always returns false so the probe no-ops cleanly.
  return {
    BitmapText: FakeBitmapText,
    Cache: { has: () => false, get: () => null },
  };
});

import { BitmapText } from 'pixi.js';
import { buildBitmapTextForRun } from '../../../../src/shapes/text/msdf/msdfRunRenderer';
import { registerMsdfFont, clearMsdfRegistry } from '../../../../src/shapes/text/msdf/msdfFontRegistry';
import type { LayoutRun } from '../../../../src/shapes/text/types';

beforeEach(() => clearMsdfRegistry());

const baseRun: LayoutRun = {
  text: 'Hello',
  fontFamily: 'Inter',
  fontWeight: 400,
  fontStyle: 'normal',
  fontSize: 16,
  color: '#000000',
  letterSpacing: 0,
  // Layout fields supplied for tests — ignored by buildBitmapTextForRun.
  inlineSize: 40,
  pmStart: 0,
  pmEnd: 5,
} as unknown as LayoutRun;

describe('buildBitmapTextForRun', () => {
  it('creates a BitmapText using the registered MSDF font family name', () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'inter-regular' });
    const bt = buildBitmapTextForRun(baseRun, { x: 10, y: 20 });
    expect(bt).toBeInstanceOf(BitmapText);
    expect((bt as any).opts.style.fontFamily).toBe('inter-regular');
    expect((bt as any).opts.style.fontSize).toBe(16);
    expect((bt as any).opts.text).toBe('Hello');
    expect(bt!.x).toBe(10);
    expect(bt!.y).toBe(20);
  });

  it('parses CSS color into tint + alpha', () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'inter-regular' });
    const bt = buildBitmapTextForRun({ ...baseRun, color: 'rgba(255, 0, 0, 0.5)' }, { x: 0, y: 0 });
    expect(bt!.tint).toBe(0xff0000);
    expect(bt!.alpha).toBeCloseTo(0.5, 2);
  });

  it('returns null when the run has no MSDF font registered (caller falls back to bitmap path)', () => {
    const bt = buildBitmapTextForRun(baseRun, { x: 0, y: 0 });
    expect(bt).toBeNull();
  });

  it('routes italic = true via fontStyle and registry key', () => {
    registerMsdfFont({ family: 'Inter', weight: 700, italic: true, bitmapFontFamily: 'inter-bold-italic' });
    const bt = buildBitmapTextForRun(
      { ...baseRun, fontStyle: 'italic', fontWeight: 700 },
      { x: 0, y: 0 },
    );
    expect((bt as any).opts.style.fontFamily).toBe('inter-bold-italic');
  });

  it('uses tintOverride when provided, ignoring run.color', () => {
    // Node-level fill semantics: a visible solid fill on the text node fully
    // replaces the per-run mark color (alpha included).
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'inter-regular' });
    const bt = buildBitmapTextForRun(
      { ...baseRun, color: 'rgba(255, 0, 0, 0.5)' },
      { x: 0, y: 0 },
      { tintOverride: { tint: 0x00ff00, alpha: 0.25 } },
    );
    expect(bt!.tint).toBe(0x00ff00);
    expect(bt!.alpha).toBeCloseTo(0.25, 5);
  });

  it('falls back to run.color when tintOverride is null/undefined', () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'inter-regular' });
    const bt = buildBitmapTextForRun(
      { ...baseRun, color: 'rgba(0, 0, 255, 1)' },
      { x: 0, y: 0 },
      { tintOverride: null },
    );
    expect(bt!.tint).toBe(0x0000ff);
  });

  it('resolves bitmap font from fontOverride tuple, ignoring run.fontFamily/Weight/Style', () => {
    // FOUT-mitigation path: when the run's target font isn't baked yet,
    // TextShape passes the previously-rendered tuple via fontOverride so
    // the user keeps seeing the old typeface during the SDF worker's bake
    // window. The run's OWN font fields stay untouched (the layout pass
    // already measured against them); only the typeface lookup uses the
    // override.
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'inter-regular' });
    const bt = buildBitmapTextForRun(
      { ...baseRun, fontFamily: 'Roboto', fontWeight: 700, fontStyle: 'italic' },
      { x: 0, y: 0 },
      { fontOverride: { family: 'Inter', weight: 400, italic: false } },
    );
    expect(bt).not.toBeNull();
    expect((bt as any).opts.style.fontFamily).toBe('inter-regular');
    // fontSize/letterSpacing/text/color from the run still apply — only the
    // typeface swapped.
    expect((bt as any).opts.style.fontSize).toBe(16);
  });

  it('returns null when fontOverride targets a tuple that ALSO has no MSDF (degraded skip-render)', () => {
    // Cold-start corner case: both the run's target AND the proposed
    // fallback are unbaked. The helper returns null and the caller
    // (TextShape) leaves the run invisible until the SDF worker lands
    // something. Documented as "case 3" in TextShape.buildSprites.
    const bt = buildBitmapTextForRun(
      { ...baseRun, fontFamily: 'Roboto', fontWeight: 700, fontStyle: 'italic' },
      { x: 0, y: 0 },
      { fontOverride: { family: 'Inter', weight: 400, italic: false } },
    );
    expect(bt).toBeNull();
  });
});
