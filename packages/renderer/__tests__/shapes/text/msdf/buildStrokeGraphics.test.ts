import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js — record GraphicsPath + Graphics calls for verification.
const pathInstances: Array<{ source: string; transforms: unknown[] }> = [];
const graphicsInstances: Array<{
  pathArg: unknown;
  strokeOpts: unknown;
}> = [];

vi.mock('pixi.js', () => {
  class FakeMatrix {
    a = 1; b = 0; c = 0; d = 1; tx = 0; ty = 0;
    translate(x: number, y: number) { this.tx += x; this.ty += y; return this; }
    scale(sx: number, sy: number) { this.a *= sx; this.d *= sy; return this; }
  }
  class FakeGraphicsPath {
    transforms: unknown[] = [];
    constructor(public source = '') { pathInstances.push(this as unknown as { source: string; transforms: unknown[] }); }
    addPath(p: FakeGraphicsPath, t?: FakeMatrix) { this.transforms.push({ source: p.source, t }); return this; }
  }
  class FakeGraphics {
    constructor() {}
    path(p: FakeGraphicsPath) {
      graphicsInstances.push({ pathArg: p, strokeOpts: null });
      return this;
    }
    stroke(opts: unknown) {
      const last = graphicsInstances[graphicsInstances.length - 1]!;
      last.strokeOpts = opts;
      return this;
    }
  }
  return { Graphics: FakeGraphics, GraphicsPath: FakeGraphicsPath, Matrix: FakeMatrix };
});

import { buildStrokeGraphics } from '../../../../src/shapes/text/msdf/buildStrokeGraphics';
import type { LayoutRun } from '../../../../src/shapes/text/types';

function makeRun(text: string, cumulativeAdvances: number[]): LayoutRun {
  return {
    text,
    fontSize: 16,
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '#000',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    pmStart: 0,
    pmEnd: text.length,
    inlineSize: cumulativeAdvances[cumulativeAdvances.length - 1] ?? 0,
    blockSize: 20,
    glyphAdvances: cumulativeAdvances,
    graphemeToCodeUnit: text.split('').map((_, i) => i),
    sourceText: text,
    graphemeToSourceCodeUnit: text.split('').map((_, i) => i),
    direction: 'ltr',
  };
}

describe('buildStrokeGraphics', () => {
  beforeEach(() => {
    pathInstances.length = 0;
    graphicsInstances.length = 0;
  });

  it('builds one Graphics per call with one stroke() invocation', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB', [10, 20]), baseX: 100, baseY: 50 }],
      codepointToPath: new Map([[65, 'M 0 0 L 10 0 Z'], [66, 'M 0 0 L 10 0 Z']]),
      stroke: { tint: 0xff0000, alpha: 1, width: 2, position: 'center' },
      upem: 1000,
    });
    expect(graphicsInstances).toHaveLength(1);
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      width: 2,
      color: 0xff0000,
      alpha: 1,
      alignment: 0.5,
    });
  });

  it('skips glyphs whose path is missing from the cache (.notdef / whitespace)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A B', [10, 15, 25]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z'], [66, 'M B Z']]),  // 32 (space) absent
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    expect(composite.transforms).toHaveLength(2);
  });

  it('translates each glyph by baseX + glyphAdvances[i-1] (with 0 for i=0)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB', [10, 20]), baseX: 100, baseY: 50 }],
      codepointToPath: new Map([[65, 'M A Z'], [66, 'M B Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    expect((composite.transforms[0] as { t: { tx: number; ty: number } }).t.tx).toBe(100);
    expect((composite.transforms[1] as { t: { tx: number; ty: number } }).t.tx).toBe(110);
  });

  it('applies y-flip via scale(fontScale, -fontScale) where fontScale = fontSize/upem', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    const matrix = (composite.transforms[0] as { t: { a: number; d: number } }).t;
    expect(matrix.a).toBeCloseTo(16 / 1000, 6);
    expect(matrix.d).toBeCloseTo(-(16 / 1000), 6);
  });

  it('maps Figma stroke.position to PIXI alignment exactly', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'outside' },
      upem: 1000,
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(0);
    pathInstances.length = 0; graphicsInstances.length = 0;
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'inside' },
      upem: 1000,
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(1);
  });

  it('passes through join / cap / miterLimit options', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center', join: 'round', cap: 'round', miterLimit: 5 },
      upem: 1000,
    });
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      join: 'round',
      cap: 'round',
      miterLimit: 5,
    });
  });

  it('defaults join to "miter", cap to "butt", miterLimit to 10 when omitted', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M A Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      join: 'miter',
      cap: 'butt',
      miterLimit: 10,
    });
  });
});
