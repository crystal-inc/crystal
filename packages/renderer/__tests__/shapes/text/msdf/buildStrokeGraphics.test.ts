import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js — record GraphicsPath instructions + Graphics calls for
// verification. `buildStrokeGraphics` pre-transforms each glyph's SVG path
// commands and emits moveTo / lineTo / quadraticCurveTo / bezierCurveTo /
// closePath calls onto a single composite GraphicsPath. Tests assert on those.
interface PathCall {
  op: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
  args: number[];
}
const pathInstances: Array<{ calls: PathCall[] }> = [];
const graphicsInstances: Array<{
  pathArg: unknown;
  strokeOpts: unknown;
}> = [];

vi.mock('pixi.js', () => {
  class FakeGraphicsPath {
    calls: PathCall[] = [];
    constructor() {
      pathInstances.push(this as unknown as { calls: PathCall[] });
    }
    moveTo(x: number, y: number) {
      this.calls.push({ op: 'moveTo', args: [x, y] });
      return this;
    }
    lineTo(x: number, y: number) {
      this.calls.push({ op: 'lineTo', args: [x, y] });
      return this;
    }
    quadraticCurveTo(cx: number, cy: number, ex: number, ey: number) {
      this.calls.push({ op: 'quadraticCurveTo', args: [cx, cy, ex, ey] });
      return this;
    }
    bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, ex: number, ey: number) {
      this.calls.push({ op: 'bezierCurveTo', args: [c1x, c1y, c2x, c2y, ex, ey] });
      return this;
    }
    closePath() {
      this.calls.push({ op: 'closePath', args: [] });
      return this;
    }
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
  return { Graphics: FakeGraphics, GraphicsPath: FakeGraphicsPath };
});

import { buildStrokeGraphics } from '../../../../src/shapes/text/msdf/buildStrokeGraphics';
import type { LayoutRun } from '../../../../src/shapes/text/types';

function makeRun(text: string, opts: { letterSpacing?: number } = {}): LayoutRun {
  return {
    text,
    fontSize: 16,
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '#000',
    letterSpacing: opts.letterSpacing ?? 0,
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
    inlineSize: 0,
    blockSize: 20,
    // glyphAdvances is no longer read by the stroke pipeline (it advances the
    // pen from the atlas, like the fill); kept only because the type requires
    // it. Caret/selection still consume it elsewhere.
    glyphAdvances: [],
    graphemeToCodeUnit: text.split('').map((_, i) => i),
    sourceText: text,
    graphemeToSourceCodeUnit: text.split('').map((_, i) => i),
    direction: 'ltr',
  };
}

/**
 * Per-codepoint advance resolver matching the BuildStrokeGraphicsInput shape.
 * `advanceFontSize` defaults to 16 (= the test fontSize) so advScale = 1 and
 * the map values ARE the per-glyph pen step in pixels — keeps the assertions
 * readable.
 */
function adv(map: Record<number, number>, advanceFontSize = 16) {
  return {
    advanceForCodepoint: (cp: number): number | undefined => map[cp],
    advanceFontSize,
  };
}

describe('buildStrokeGraphics', () => {
  beforeEach(() => {
    pathInstances.length = 0;
    graphicsInstances.length = 0;
  });

  it('builds one Graphics per call with one stroke() invocation', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB'), baseX: 100, baseY: 50 }],
      codepointToPath: new Map([[65, 'M 0 0 L 10 0 Z'], [66, 'M 0 0 L 10 0 Z']]),
      stroke: { tint: 0xff0000, alpha: 1, width: 2, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10, 66: 10 }),
    });
    expect(graphicsInstances).toHaveLength(1);
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      width: 2,
      color: 0xff0000,
      alpha: 1,
      alignment: 0.5,
    });
  });

  it('skips DRAWING a glyph with no path but still advances the pen (whitespace)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A B'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z'], [66, 'M 0 0 Z']]), // space (32) has no outline
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10, 32: 5, 66: 10 }), // space DOES have an atlas advance
    });
    const composite = pathInstances[0]!;
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    // A + B draw (2 moves); the space advances the pen but draws nothing.
    expect(moves).toHaveLength(2);
    // B lands after A's advance (10) + the space's advance (5) = 15.
    expect(moves[1]!.args[0]).toBe(15);
  });

  it('advances the pen by the ATLAS advance per glyph (baseX + Σ advance)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB'), baseX: 100, baseY: 50 }],
      codepointToPath: new Map([
        [65, 'M 0 0 Z'],
        [66, 'M 0 0 Z'],
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10, 66: 10 }),
    });
    const composite = pathInstances[0]!;
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    // Glyph A at baseX + 0 = 100; glyph B at baseX + advance(A) = 100 + 10 = 110.
    expect(moves[0]!.args[0]).toBe(100);
    expect(moves[1]!.args[0]).toBe(110);
  });

  it('adds letterSpacing once per glyph — matching the fill (no off-by-one)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('ABC', { letterSpacing: 4 }), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z'], [66, 'M 0 0 Z'], [67, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10, 66: 10, 67: 10 }),
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    // A at 0; B at 10 + 4 = 14; C at 14 + 10 + 4 = 28. (Σ advance + g·letterSpacing.)
    expect(moves[0]!.args[0]).toBe(0);
    expect(moves[1]!.args[0]).toBe(14);
    expect(moves[2]!.args[0]).toBe(28);
  });

  it('scales the atlas advance by fontSize / advanceFontSize', () => {
    // advanceFontSize 64, fontSize 16 → advScale 0.25. advance(A)=40 atlas units
    // → 10px pen step.
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z'], [66, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 40, 66: 40 }, 64),
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    expect(moves[1]!.args[0]).toBeCloseTo(10, 6); // 40 * (16/64)
  });

  it('applies y-flip and fontScale (upem) to glyph SHAPE coordinates', () => {
    // Glyph path: M 0 1000 (top of glyph in y-up DU). After
    // scale(fontScale, -fontScale) with fontScale = 16/1000 = 0.016:
    //   x = 0 * 0.016 = 0 ; y = 1000 * -0.016 = -16 (y-up DU → y-down px).
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 1000 L 100 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    const composite = pathInstances[0]!;
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    const lines = composite.calls.filter((c) => c.op === 'lineTo');
    expect(moves[0]!.args[0]).toBeCloseTo(0, 6);
    expect(moves[0]!.args[1]).toBeCloseTo(-16, 6);
    expect(lines[0]!.args[0]).toBeCloseTo(100 * 0.016, 6);
    expect(lines[0]!.args[1]).toBeCloseTo(0, 6);
  });

  it('supports M, L, Q, C, Z commands (the subset HarfBuzz emits)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [65, 'M 0 0 L 100 0 Q 200 100 300 0 C 400 0 500 50 600 0 Z'],
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    const composite = pathInstances[0]!;
    const ops = composite.calls.map((c) => c.op);
    expect(ops).toEqual([
      'moveTo',
      'lineTo',
      'quadraticCurveTo',
      'bezierCurveTo',
      'closePath',
    ]);
  });

  it('maps stroke.position to PIXI alignment exactly', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'outside' },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(0);
    pathInstances.length = 0;
    graphicsInstances.length = 0;
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'inside' },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(1);
  });

  it('passes through join / cap / miterLimit options', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center', join: 'round', cap: 'round', miterLimit: 5 },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      join: 'round',
      cap: 'round',
      miterLimit: 5,
    });
  });

  it('defaults join to "round" (avoids miter spikes at acute glyph junctions), cap "butt", miterLimit 10', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10 }),
    });
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      join: 'round',
      cap: 'butt',
      miterLimit: 10,
    });
  });

  it('walks grapheme clusters for astral codepoints (emoji), advancing per atlas advance', () => {
    // "A😀B": A (1 grapheme), 😀 U+1F600 (surrogate pair, 1 grapheme), B.
    // Pen: A at 0; 😀 at advance(A)=10; B at advance(A)+advance(😀)=10+20=30.
    const text = 'A\u{1F600}B';
    buildStrokeGraphics({
      runs: [{ run: makeRun(text), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [0x41, 'M 0 0 Z'],
        [0x1f600, 'M 0 0 Z'],
        [0x42, 'M 0 0 Z'],
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 0x41: 10, 0x1f600: 20, 0x42: 10 }),
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    expect(moves).toHaveLength(3);
    expect(moves[0]!.args[0]).toBe(0); // A
    expect(moves[1]!.args[0]).toBe(10); // 😀
    expect(moves[2]!.args[0]).toBe(30); // B
  });

  it('walks grapheme clusters for combining sequences (advance from the base codepoint)', () => {
    // "éX": e + combining acute = 1 grapheme (é), then X. The base 'e' carries
    // the outline + the grapheme's advance; the combining mark has no path and
    // is not a separate grapheme. X lands at advance(e).
    const text = 'e\u0301X'; // decomposed: e + U+0301 combining acute
    buildStrokeGraphics({
      runs: [{ run: makeRun(text), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [0x65, 'M 0 0 Z'], // e
        [0x58, 'M 0 0 Z'], // X
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 0x65: 12, 0x58: 13 }),
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    expect(moves).toHaveLength(2);
    expect(moves[0]!.args[0]).toBe(0); // é at start
    expect(moves[1]!.args[0]).toBe(12); // X at advance(e)
  });

  it('skips a codepoint absent from the font entirely (no draw, no advance) — matches PixiJS', () => {
    // 'B' has no atlas advance entry → PixiJS would skip it; the pen must not
    // move for it (and it must not draw), so 'C' lands right after 'A'.
    buildStrokeGraphics({
      runs: [{ run: makeRun('ABC'), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z'], [66, 'M 0 0 Z'], [67, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
      ...adv({ 65: 10, 67: 10 }), // 66 ('B') deliberately missing
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    expect(moves).toHaveLength(2); // A + C only
    expect(moves[0]!.args[0]).toBe(0); // A
    expect(moves[1]!.args[0]).toBe(10); // C right after A (B added nothing)
  });
});
