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
  return { BitmapText: FakeBitmapText };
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
});
