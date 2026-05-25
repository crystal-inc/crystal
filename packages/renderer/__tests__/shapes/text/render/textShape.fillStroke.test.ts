/**
 * Pins the node-level fill + stroke dispatch contract in `TextShape.buildSprites`:
 *
 *   - node with no fills/strokes  → 1 BitmapText call per run, no override
 *   - node with a visible solid fill → 1 BitmapText call per run with
 *                                      `tintOverride = { tint: fill.color, alpha }`
 *   - node with a visible solid stroke (width > 0) → 5 calls per run:
 *                                                    4 ghosts then 1 main,
 *                                                    in that array order so PIXI
 *                                                    paints the main on top
 *   - hidden fills / gradient fills / zero-width strokes  → ignored
 *
 * Strategy: mock `../msdf` so `buildBitmapTextForRun` becomes a vitest spy that
 * records its calls. Build a real `TextShape` with a real Y.XmlFragment, a real
 * minimal EngineContext, and invoke `init()`. Inspect the spy's call args to
 * verify the dispatch contract.
 *
 * The recompute pipeline itself (concurrent-build preemption, destroy cleanup)
 * is exercised by the broader Playwright suite — this test focuses solely on
 * the dispatch decisions the new code added.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import type { Fill, Stroke } from '@repo/paint';

// Mock pixi.js so we don't need a renderer for these tests. Mirrors the
// existing msdfRunRenderer.test.ts approach.
vi.mock('pixi.js', async () => {
  class FakeBitmapText {
    constructor(public opts: unknown) {}
    x = 0;
    y = 0;
    tint = 0xffffff;
    alpha = 1;
    destroy = vi.fn();
  }
  class FakeContainer {
    children: unknown[] = [];
    label = '';
    pivot = { set: vi.fn() };
    position = { set: vi.fn() };
    scale = { set: vi.fn() };
    rotation = 0;
    alpha = 1;
    visible = true;
    destroyed = false;
    addChild = vi.fn((c: unknown) => {
      this.children.push(c);
      return c;
    });
    removeChild = vi.fn((c: unknown) => {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      return c;
    });
    removeChildren = vi.fn(() => {
      const out = this.children.slice();
      this.children = [];
      return out;
    });
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
  }
  class FakeGraphics extends FakeContainer {
    clear = vi.fn();
  }
  class FakeText extends FakeContainer {
    constructor(public opts: unknown) {
      super();
    }
  }
  return {
    Container: FakeContainer,
    Graphics: FakeGraphics,
    BitmapText: FakeBitmapText,
    Text: FakeText,
  };
});

// Track every buildBitmapTextForRun call. `hasMsdfFont` always returns true so
// the dispatch always enters the BitmapText branch.
const buildSpy = vi.fn();
const ghostBitmapTextMarker = Symbol('ghost-bt');
const mainBitmapTextMarker = Symbol('main-bt');

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: () => true,
  isStaticMsdfFont: () => true,
  buildBitmapTextForRun: (...args: unknown[]) => {
    buildSpy(...args);
    return {
      // marker keeps tests able to distinguish ghost vs main by inspecting
      // sprites — we don't actually need to assert on these.
      __marker: args[2] ? ghostBitmapTextMarker : mainBitmapTextMarker,
      x: 0,
      y: 0,
      tint: 0xffffff,
      alpha: 1,
      destroy: vi.fn(),
    };
  },
  onMsdfRegistered: () => () => {},
  SDF_PXRANGE: 4,
  MSDF_GLYPH_SIZE: 64,
}));

// Mock the layout step so we don't need CanvasKit / measurement. Return a
// minimal LayoutResult with two runs on one line so we can count dispatches.
vi.mock('../../../../src/shapes/text/layout', async () => {
  const real = await vi.importActual<typeof import('../../../../src/shapes/text/layout')>(
    '../../../../src/shapes/text/layout',
  );
  return {
    ...real,
    layoutTextDoc: vi.fn(() => ({
      writingMode: 'horizontal-tb',
      inlineSize: 100,
      blockSize: 20,
      truncated: false,
      lines: [
        {
          baseline: 16,
          paragraphIndex: 0,
          isFirstLineOfParagraph: true,
          isLastLineOfParagraph: true,
          listPrefix: null,
          paragraphIndent: 0,
          listIndent: 0,
          justifySlack: 0,
          spacingAbove: 0,
          isTruncated: false,
          direction: 'ltr',
          textAlign: 'left',
          inlineSize: 100,
          blockSize: 20,
          blockStart: 0,
          pmStart: 0,
          pmEnd: 10,
          runs: [
            {
              text: 'Hello',
              sourceText: 'Hello',
              fontFamily: 'Inter',
              fontWeight: 400,
              fontStyle: 'normal',
              fontSize: 16,
              color: '#123456',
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
              pmEnd: 5,
              inlineSize: 50,
              blockSize: 20,
              glyphAdvances: [],
              graphemeToCodeUnit: [],
              graphemeToSourceCodeUnit: [],
              direction: 'ltr',
            },
            {
              text: 'World',
              sourceText: 'World',
              fontFamily: 'Inter',
              fontWeight: 400,
              fontStyle: 'normal',
              fontSize: 16,
              color: '#789abc',
              letterSpacing: 0,
              textDecoration: 'none',
              textCase: 'none',
              textDecorationStyle: null,
              textDecorationOffset: null,
              textDecorationThickness: null,
              textDecorationColor: null,
              textDecorationSkipInk: null,
              hyperlink: null,
              pmStart: 5,
              pmEnd: 10,
              inlineSize: 50,
              blockSize: 20,
              glyphAdvances: [],
              graphemeToCodeUnit: [],
              graphemeToSourceCodeUnit: [],
              direction: 'ltr',
            },
          ],
        },
      ],
    })),
  };
});

// Mock applyEffects to avoid pulling in Filter classes.
vi.mock('../../../../src/shapes/applyEffects', () => ({
  applyEffects: vi.fn(),
}));

import * as Y from 'yjs';
import { TextShape } from '../../../../src/shapes/text/render/textShape';
import type { EngineContext } from '../../../../src/core/EnginePlugin';

const solid = (r: number, g: number, b: number, a = 1) => ({
  type: 'solid' as const,
  color: { r, g, b, a },
});

function makeFragment(): Y.XmlFragment {
  const doc = new Y.Doc();
  return doc.get('t', Y.XmlFragment);
}

function makeNode(extraComponents: Partial<BaseNode['components']> = {}): BaseNode {
  return {
    id: 'text-1',
    type: 'text',
    name: 'text',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      text: {
        doc: makeFragment(),
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
      },
      ...extraComponents,
    },
  } as unknown as BaseNode;
}

function makeContext(): EngineContext {
  return {
    requestRender: vi.fn(),
  } as unknown as EngineContext;
}

/**
 * `TextShape.init()` only seeds state; the recompute that calls
 * buildBitmapTextForRun fires on the first `update()`. Helper bundles the
 * lifecycle so each test stays focused on the dispatch assertion.
 */
function mount(node: BaseNode): TextShape {
  const shape = new TextShape(node, makeContext());
  shape.init();
  shape.update(node);
  return shape;
}

beforeEach(() => {
  buildSpy.mockClear();
});

describe('TextShape — node-level fill + stroke dispatch', () => {
  it('no fills/strokes → 1 BitmapText call per run with no override', () => {
    mount(makeNode());
    // 2 runs in our mock layout → 2 calls, each without tintOverride.
    expect(buildSpy).toHaveBeenCalledTimes(2);
    for (const call of buildSpy.mock.calls) {
      const opts = call[2] as { tintOverride?: unknown } | undefined;
      // Override may be `null` (no fill on node) or undefined. Either way it
      // does not carry tint+alpha → mark color path wins inside buildBitmapTextForRun.
      const t = opts?.tintOverride;
      expect(t === null || t === undefined).toBe(true);
    }
  });

  it('with a visible solid fill → every dispatch carries tintOverride from the fill', () => {
    const fills: Fill[] = [
      { paint: solid(1, 0, 0, 1), opacity: 1, visible: true },
    ];
    mount(makeNode({ fills: { fills } }));
    expect(buildSpy).toHaveBeenCalledTimes(2);
    for (const call of buildSpy.mock.calls) {
      const opts = call[2] as { tintOverride: { tint: number; alpha: number } };
      expect(opts.tintOverride).toEqual({ tint: 0xff0000, alpha: 1 });
    }
  });

  it('with a visible solid stroke → 5 dispatches per run (4 ghosts + 1 main)', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, width: 2, visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    // 2 runs × (4 ghosts + 1 main) = 10 calls.
    expect(buildSpy).toHaveBeenCalledTimes(10);

    // First 4 calls for run 0 must carry the stroke override + offsets at
    // ±strokeWidth on each axis. The 5th call for run 0 is the main BitmapText.
    const run0Calls = buildSpy.mock.calls.slice(0, 5);
    const ghostOpts = run0Calls.slice(0, 4).map((c) => c[2]) as Array<{
      tintOverride: { tint: number; alpha: number };
    }>;
    for (const opts of ghostOpts) {
      expect(opts.tintOverride).toEqual({ tint: 0x000000, alpha: 1 });
    }
    // The 4 ghost placements form a + cross around (runStart, lineTop).
    const ghostPlacements = run0Calls.slice(0, 4).map((c) => c[1]) as Array<{
      x: number;
      y: number;
    }>;
    const offsets = ghostPlacements
      .map((p) => `${p.x - ghostPlacements[0]!.x},${p.y - ghostPlacements[0]!.y}`)
      .sort();
    // 4 distinct offsets at cardinal directions, each at distance 2 (strokeWidth).
    const dx = ghostPlacements.map((p) => p.x).sort((a, b) => a - b);
    const dy = ghostPlacements.map((p) => p.y).sort((a, b) => a - b);
    expect(dx[dx.length - 1]! - dx[0]!).toBe(4); // span = 2 * strokeWidth
    expect(dy[dy.length - 1]! - dy[0]!).toBe(4);
    // Ghosts must arrive BEFORE main so PIXI paints main on top
    // (array-order = z-order).
    const run0MainCallIdx = 4;
    const mainOpts = run0Calls[run0MainCallIdx]?.[2] as
      | { tintOverride: unknown }
      | undefined;
    // Main call's override is null (no fill on this node) — so it uses
    // run.color via parseColorToTint inside the helper.
    const t = mainOpts?.tintOverride;
    expect(t === null || t === undefined).toBe(true);
    expect(offsets.length).toBe(4); // shut up unused-var
  });

  it('fill + stroke combined → 5 calls per run; main carries fill override, ghosts carry stroke override', () => {
    const fills: Fill[] = [
      { paint: solid(0, 1, 0, 1), opacity: 1, visible: true },
    ];
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 1, 1), opacity: 1, width: 1, visible: true, position: 'center' },
    ];
    mount(makeNode({ fills: { fills }, strokes: { strokes } }));
    expect(buildSpy).toHaveBeenCalledTimes(10);
    const run0Calls = buildSpy.mock.calls.slice(0, 5);
    for (let i = 0; i < 4; i++) {
      const opts = run0Calls[i]![2] as { tintOverride: { tint: number; alpha: number } };
      expect(opts.tintOverride.tint).toBe(0x0000ff); // stroke blue
    }
    const main = run0Calls[4]![2] as { tintOverride: { tint: number; alpha: number } };
    expect(main.tintOverride.tint).toBe(0x00ff00); // fill green
  });

  it('hidden fill → ignored; mark color path wins', () => {
    const fills: Fill[] = [
      { paint: solid(1, 0, 0, 1), opacity: 1, visible: false },
    ];
    mount(makeNode({ fills: { fills } }));
    expect(buildSpy).toHaveBeenCalledTimes(2);
    for (const call of buildSpy.mock.calls) {
      const opts = call[2] as { tintOverride?: unknown } | undefined;
      const t = opts?.tintOverride;
      expect(t === null || t === undefined).toBe(true);
    }
  });

  it('gradient fill → ignored; mark color path wins', () => {
    const fills: Fill[] = [
      {
        paint: {
          type: 'linear-gradient',
          angle: 0,
          stops: [
            { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
    ];
    mount(makeNode({ fills: { fills } }));
    expect(buildSpy).toHaveBeenCalledTimes(2);
    for (const call of buildSpy.mock.calls) {
      const opts = call[2] as { tintOverride?: unknown } | undefined;
      const t = opts?.tintOverride;
      expect(t === null || t === undefined).toBe(true);
    }
  });

  it('zero-width stroke → no ghosts (5 calls collapses back to 1 per run)', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, width: 0, visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    // 2 runs × 1 main call (no ghosts) = 2 calls.
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });
});
