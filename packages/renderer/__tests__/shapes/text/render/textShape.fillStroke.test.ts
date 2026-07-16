/**
 * Pins the node-level fill + stroke dispatch contract in `TextShape.buildSprites`:
 *
 *   - node with no fills/strokes  → 1 BitmapText call per run, no Graphics stroke
 *     layer
 *   - node with a visible solid fill → 1 BitmapText call per run with
 *                                      `tintOverride = { tint: fill.color, alpha }`
 *   - node with N visible solid strokes (width > 0) → 1 BitmapText call per run
 *     for the fill AND N `buildStrokeGraphics` calls (one per stroke layer,
 *     capped at 3). Strokes are pushed (in spec order) AFTER the fills so they
 *     paint ON TOP (standard paint-order: fill then stroke).
 *   - hidden fills / gradient fills / gradient strokes / zero-width strokes /
 *     invisible strokes are skipped at `resolveNodeTextPaint` time and never
 *     reach `buildStrokeGraphics`.
 *
 * Strategy: mock `../msdf` so both `buildBitmapTextForRun` and
 * `buildStrokeGraphics` become vitest spies that record their calls. Build a
 * real `TextShape` with a real Y.XmlFragment + minimal EngineContext, and
 * invoke `init()` + `update()`. Inspect the spies' call args to verify the
 * dispatch contract.
 *
 * The recompute pipeline itself (concurrent-build preemption, destroy cleanup)
 * is exercised by the broader Playwright suite — this test focuses solely on
 * the dispatch decisions the vector-path stroke pipeline added.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { uniformStrokeWeight, type Fill, type Stroke } from '@repo/paint';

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

// Track every buildBitmapTextForRun + buildStrokeGraphics call. `hasMsdfFont`
// always returns true so the dispatch always enters the BitmapText branch.
const buildBitmapTextSpy = vi.fn();
const buildStrokeGraphicsSpy = vi.fn();

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: () => true,
  buildBitmapTextForRun: (...args: unknown[]) => {
    buildBitmapTextSpy(...args);
    return {
      bt: {
        x: 0,
        y: 0,
        tint: 0xffffff,
        alpha: 1,
        destroy: vi.fn(),
      },
      missingCharsCount: 0,
    };
  },
  buildStrokeGraphics: (input: unknown) => {
    buildStrokeGraphicsSpy(input);
    return {
      destroy: vi.fn(),
    };
  },
  onMsdfRegistered: () => () => {},
  // Cross-family fallback resolution — returns null so dispatch uses the
  // run's own font without an override here. These tests assert dispatch
  // counts, not fallback chains.
  findNearestMsdfInFamily: () => null,
  // Per-font baseline alignment lookup. Returns null → TextShape's
  // computePerFontTopY falls back to the shared lineTopY (pre-Tier-2
  // behavior). These tests run with a uniform font per line so the
  // alignment math is a no-op anyway.
  getMsdfFontFamily: () => null,
  SDF_PXRANGE: 4,
  MSDF_GLYPH_SIZE: 64,
}));

// Stroke pipeline needs a non-null codepoint→path map to actually call
// `buildStrokeGraphics`. Wire the active SDF font store + the harfbuzzjs
// registry so `lookupGlyphPaths` resolves through the spy paths.
vi.mock('../../../../src/shapes/text/sdf/activeFontStore', () => ({
  getActiveFontStore: () => ({
    // Return a deterministic non-empty map; the test doesn't assert on the
    // map's contents, only that strokes were dispatched with it.
    getPaths: () => new Map<number, string>([[72, 'M0 0 L10 10']]),
    // Stroke dispatch reads upem from the store via getUpem. Return null
    // so TextShape falls back to its hardcoded 2048 default — the tests
    // assert on dispatch count, not on the scale value.
    getUpem: () => null,
  }),
}));

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getRegistered: () => ({ hash: 'test-hash' }),
  // fontReadiness.defaultRunReady (via the swap-hold readiness check) probes
  // the family's faces to tell a mid-bake glyph from an unbakeable one. No
  // faces → nothing bakeable → the run counts as ready, so these
  // dispatch-count tests render normally instead of entering a hold.
  getRegisteredAllSubsets: () => [],
  // The stroke path calls ensureBundledGlyphPaths → isBundledFont first.
  // These dispatch-count tests use a non-bundled mock font, so → false makes
  // it a no-op (paths come from the mocked active-store getPaths above).
  isBundledFont: () => false,
}));

// The stroke pen now reads per-glyph advances off the fill's BitmapFont via
// `lookupGlyphAdvances` (PixiJS Cache). Stub it so it resolves without a real
// BitmapFont — these tests only assert the dispatch contract, not positions.
// The rest of strokePlacement (lookupGlyphPaths / collectStrokeRunPlacements /
// lookupFontUpem) stays real, wired through the active-store + registry mocks.
vi.mock('../../../../src/shapes/text/render/strokePlacement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/shapes/text/render/strokePlacement')>();
  return {
    ...actual,
    lookupGlyphAdvances: () => ({ advanceForCodepoint: () => 10, advanceFontSize: 64 }),
  };
});

// Mock the layout step so we don't need harfbuzzjs / measurement. Return a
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
  refreshEffectCacheTexture: vi.fn(),
  isEffectCacheActive: vi.fn(() => false),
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
    lodFlags: { showText: true, showShadows: true, solidFills: true, showContainerLabels: true },
    state: { getViewport: () => ({ x: 0, y: 0, scale: 1 }) },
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
  buildBitmapTextSpy.mockClear();
  buildStrokeGraphicsSpy.mockClear();
});

describe('TextShape — node-level fill + stroke dispatch', () => {
  it('no fills/strokes → 1 BitmapText call per run, no Graphics stroke layer', () => {
    mount(makeNode());
    // 2 runs in the mock layout → 2 BitmapText calls, each without tintOverride.
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    expect(buildStrokeGraphicsSpy).not.toHaveBeenCalled();
    for (const call of buildBitmapTextSpy.mock.calls) {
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
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    expect(buildStrokeGraphicsSpy).not.toHaveBeenCalled();
    for (const call of buildBitmapTextSpy.mock.calls) {
      const opts = call[2] as { tintOverride: { tint: number; alpha: number } };
      expect(opts.tintOverride).toEqual({ tint: 0xff0000, alpha: 1 });
    }
  });

  it('node with 1 visible solid stroke → 1 BitmapText call per run + 1 Graphics stroke layer', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    // 2 runs → 2 BitmapText calls. 1 stroke entry → 1 buildStrokeGraphics call.
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    expect(buildStrokeGraphicsSpy).toHaveBeenCalledTimes(1);
    const input = buildStrokeGraphicsSpy.mock.calls[0]![0] as {
      stroke: { tint: number; width: number; position: string };
    };
    expect(input.stroke).toMatchObject({
      tint: 0x000000,
      width: 2,
      position: 'center',
    });
  });

  it('fill + stroke combined → 2 BitmapText calls carry fill override, 1 stroke graphics layer', () => {
    const fills: Fill[] = [
      { paint: solid(0, 1, 0, 1), opacity: 1, visible: true },
    ];
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 1, 1), opacity: 1, weight: uniformStrokeWeight(1), visible: true, position: 'center' },
    ];
    mount(makeNode({ fills: { fills }, strokes: { strokes } }));
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    expect(buildStrokeGraphicsSpy).toHaveBeenCalledTimes(1);
    for (const call of buildBitmapTextSpy.mock.calls) {
      const opts = call[2] as { tintOverride: { tint: number; alpha: number } };
      expect(opts.tintOverride.tint).toBe(0x00ff00); // fill green
    }
    const strokeInput = buildStrokeGraphicsSpy.mock.calls[0]![0] as {
      stroke: { tint: number };
    };
    expect(strokeInput.stroke.tint).toBe(0x0000ff); // stroke blue
  });

  it('node with 3 stacked strokes → 3 buildStrokeGraphics calls in spec order', () => {
    // TextShape iterates nodeStrokes FORWARD (call order mirrors spec order).
    // Z-order vs the fill is position-dependent (center behind, inside/outside
    // on top) — asserted visually, not here; this pins the dispatch contract.
    const strokes: Stroke[] = [
      { paint: solid(1, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(1), visible: true, position: 'center' },
      { paint: solid(0, 1, 0, 1), opacity: 1, weight: uniformStrokeWeight(3), visible: true, position: 'center' },
      { paint: solid(0, 0, 1, 1), opacity: 1, weight: uniformStrokeWeight(5), visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    expect(buildStrokeGraphicsSpy).toHaveBeenCalledTimes(3);
    // Forward iteration → widths in spec order.
    const widths = buildStrokeGraphicsSpy.mock.calls.map(
      (c) => (c[0] as { stroke: { width: number } }).stroke.width,
    );
    expect(widths).toEqual([1, 3, 5]);
  });

  it('drops the 4th stroke silently (per spec max=3)', () => {
    const strokes: Stroke[] = [
      { paint: solid(1, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(1), visible: true, position: 'center' },
      { paint: solid(0, 1, 0, 1), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'center' },
      { paint: solid(0, 0, 1, 1), opacity: 1, weight: uniformStrokeWeight(3), visible: true, position: 'center' },
      { paint: solid(1, 1, 0, 1), opacity: 1, weight: uniformStrokeWeight(4), visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    expect(buildStrokeGraphicsSpy).toHaveBeenCalledTimes(3);
  });

  it('gradient stroke is skipped (matches existing v1 fill behaviour)', () => {
    const strokes: Stroke[] = [
      {
        paint: {
          type: 'linear-gradient',
          angle: 0,
          stops: [
            { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        weight: uniformStrokeWeight(2),
        visible: true,
        position: 'center',
      },
    ];
    mount(makeNode({ strokes: { strokes } }));
    expect(buildStrokeGraphicsSpy).not.toHaveBeenCalled();
  });

  it('zero-width stroke is skipped', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(0), visible: true, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    expect(buildStrokeGraphicsSpy).not.toHaveBeenCalled();
  });

  it('invisible stroke is skipped', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(2), visible: false, position: 'center' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    expect(buildStrokeGraphicsSpy).not.toHaveBeenCalled();
  });

  it('stroke positions pass through to buildStrokeGraphics', () => {
    const strokes: Stroke[] = [
      { paint: solid(0, 0, 0, 1), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'outside' },
    ];
    mount(makeNode({ strokes: { strokes } }));
    const input = buildStrokeGraphicsSpy.mock.calls[0]![0] as {
      stroke: { position: string };
    };
    expect(input.stroke.position).toBe('outside');
  });

  it('hidden fill → ignored; mark color path wins', () => {
    const fills: Fill[] = [
      { paint: solid(1, 0, 0, 1), opacity: 1, visible: false },
    ];
    mount(makeNode({ fills: { fills } }));
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    for (const call of buildBitmapTextSpy.mock.calls) {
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
            { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
    ];
    mount(makeNode({ fills: { fills } }));
    expect(buildBitmapTextSpy).toHaveBeenCalledTimes(2);
    for (const call of buildBitmapTextSpy.mock.calls) {
      const opts = call[2] as { tintOverride?: unknown } | undefined;
      const t = opts?.tintOverride;
      expect(t === null || t === undefined).toBe(true);
    }
  });
});
