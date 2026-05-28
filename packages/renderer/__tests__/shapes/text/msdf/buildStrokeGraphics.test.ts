import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js — record GraphicsPath instructions + Graphics calls for
// verification. The new buildStrokeGraphics pre-transforms each glyph's
// SVG path commands and emits moveTo / lineTo / quadraticCurveTo /
// bezierCurveTo / closePath calls onto a single composite GraphicsPath
// (no nested addPath + transform). Tests assert on those recorded calls.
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
      codepointToPath: new Map([[65, 'M 0 0 Z'], [66, 'M 0 0 Z']]), // 32 (space) absent
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    // Two glyphs render → two M (moveTo) calls.
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    expect(moves).toHaveLength(2);
  });

  it('translates each glyph by baseX + glyphAdvances[i-1] (with 0 for i=0)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('AB', [10, 20]), baseX: 100, baseY: 50 }],
      codepointToPath: new Map([
        [65, 'M 0 0 Z'],
        [66, 'M 0 0 Z'],
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    // Glyph A is at baseX + 0 = 100.
    // Glyph B is at baseX + advances[0] = 100 + 10 = 110.
    // fontScale = 16/1000 = 0.016, glyph's (0,0) maps to (tx, ty).
    expect(moves[0]!.args[0]).toBe(100);
    expect(moves[1]!.args[0]).toBe(110);
  });

  it('applies y-flip and fontScale to glyph coordinates', () => {
    // Glyph path: M 0 1000 (top of glyph in y-up DU, since baseline=0
    // and ascender~=upem). After `scale(fontScale, -fontScale)` + `translate(0, 0)`:
    //   x = 0 * 0.016 + 0 = 0
    //   y = 1000 * -0.016 + 0 = -16
    // The y-flip converts y-up DU to y-down pixels.
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 1000 L 100 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const composite = pathInstances[0]!;
    const moves = composite.calls.filter((c) => c.op === 'moveTo');
    const lines = composite.calls.filter((c) => c.op === 'lineTo');
    expect(moves[0]!.args[0]).toBeCloseTo(0, 6);
    expect(moves[0]!.args[1]).toBeCloseTo(-16, 6); // y=1000 * -0.016
    expect(lines[0]!.args[0]).toBeCloseTo(100 * 0.016, 6); // x=100 * 0.016 = 1.6
    expect(lines[0]!.args[1]).toBeCloseTo(0, 6); // y=0 * -0.016 = 0
  });

  it('supports M, L, Q, C, Z commands (the subset HarfBuzz emits)', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [65, 'M 0 0 L 100 0 Q 200 100 300 0 C 400 0 500 50 600 0 Z'],
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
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
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'outside' },
      upem: 1000,
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(0);
    pathInstances.length = 0;
    graphicsInstances.length = 0;
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'inside' },
      upem: 1000,
    });
    expect((graphicsInstances[0]!.strokeOpts as { alignment: number }).alignment).toBe(1);
  });

  it('passes through join / cap / miterLimit options', () => {
    buildStrokeGraphics({
      runs: [{ run: makeRun('A', [10]), baseX: 0, baseY: 0 }],
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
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
      codepointToPath: new Map([[65, 'M 0 0 Z']]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    expect(graphicsInstances[0]!.strokeOpts).toMatchObject({
      join: 'miter',
      cap: 'butt',
      miterLimit: 10,
    });
  });

  it('indexes glyphAdvances by grapheme for astral codepoints (emoji)', () => {
    // "A😀B": A is 1 code unit (1 grapheme), 😀 (U+1F600) is a surrogate pair
    // (2 code units, 1 grapheme), B is 1 code unit (1 grapheme). The run has
    // 3 graphemes, so glyphAdvances is grapheme-indexed with 3 entries:
    //   advances[0] = end of A   = 10
    //   advances[1] = end of 😀  = 30
    //   advances[2] = end of B   = 40
    // The buggy code-unit walk read advances[3] (undefined → 0) for B's x and
    // misaligned 😀. Grapheme walk must place:
    //   A  at baseX + 0  = 0
    //   😀 at baseX + advances[0] = 10
    //   B  at baseX + advances[1] = 30
    const text = 'A\u{1F600}B';
    const run = makeRun(text, [10, 30, 40]);
    buildStrokeGraphics({
      runs: [{ run, baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [0x41, 'M 0 0 Z'], // A
        [0x1f600, 'M 0 0 Z'], // 😀
        [0x42, 'M 0 0 Z'], // B
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    // Three glyphs paint, each at its grapheme-indexed x position.
    expect(moves).toHaveLength(3);
    expect(moves[0]!.args[0]).toBe(0); // A
    expect(moves[1]!.args[0]).toBe(10); // 😀 at advances[0]
    expect(moves[2]!.args[0]).toBe(30); // B at advances[1]
  });

  it('indexes glyphAdvances by grapheme for combining sequences', () => {
    // "éX": e + combining acute = 2 code units but 1 grapheme (é),
    // followed by X (1 grapheme). The run has 2 graphemes, so glyphAdvances
    // is grapheme-indexed with 2 entries:
    //   advances[0] = end of é = 12
    //   advances[1] = end of X = 25
    // The base 'e' carries the outline; the combining mark codepoint has no
    // path entry. Grapheme walk reads the base codepoint at the grapheme
    // start and places X at advances[0], not at a code-unit-drifted index.
    const text = 'e\u0301X'; // e + combining acute (decomposed)
    const run = makeRun(text, [12, 25]);
    buildStrokeGraphics({
      runs: [{ run, baseX: 0, baseY: 0 }],
      codepointToPath: new Map([
        [0x65, 'M 0 0 Z'], // e (base of the é grapheme)
        [0x58, 'M 0 0 Z'], // X
      ]),
      stroke: { tint: 0, alpha: 1, width: 1, position: 'center' },
      upem: 1000,
    });
    const moves = pathInstances[0]!.calls.filter((c) => c.op === 'moveTo');
    // Two glyphs paint (é via its base codepoint, then X).
    expect(moves).toHaveLength(2);
    expect(moves[0]!.args[0]).toBe(0); // é at start
    expect(moves[1]!.args[0]).toBe(12); // X at advances[0]
  });
});
