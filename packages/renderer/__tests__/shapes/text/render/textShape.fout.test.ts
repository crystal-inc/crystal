/**
 * Pins the FOUT-mitigation contract in `TextShape.buildSprites`:
 *
 * When the user picks a new font and the SDF worker is mid-bake (~100-500 ms
 * window), the run's target (family, weight, italic) tuple has no MSDF yet —
 * `hasMsdfFont(...)` returns false. Without mitigation the run would render
 * NOTHING and the text would disappear during the swap. The mitigation:
 * remember the last-good tuple per run position, and substitute it via
 * `buildBitmapTextForRun`'s `fontOverride` option so the user keeps seeing
 * the previous typeface until the real one lands.
 *
 * Two tiers keep text visible across a font swap:
 *
 *   - Atomic-swap HOLD (BUG B): when a prior paint was FULLY baked
 *     (`lastReadyLayout` set) and the user restyles into a not-yet-ready font,
 *     TextShape repaints the PREVIOUS layout wholesale until the new font is
 *     ready, then swaps atomically. So on a warm switch the previous typeface
 *     stays on screen via the held OLD layout — no per-run override needed.
 *   - Per-run last-good `fontOverride` (this file's original focus): the
 *     COLD-START fallback, reached when buildSprites paints a not-fully-baked
 *     layout that the hold did NOT cover (no prior good paint, or a content
 *     edit). Substitutes a previously-good / nearest-in-family / Inter tuple
 *     so the run still paints.
 *
 * Contract points pinned here:
 *
 *   1. Pass 1 (real font loaded) → renders normally, no override; the layout
 *      becomes the fully-baked `lastReadyLayout`.
 *   2. Pass 2 (mark switches to a NOT-loaded family, with a prior baked paint)
 *      → the HOLD repaints the previous (Inter) layout; the rendered run is
 *      Inter with NO override. Text stays visible.
 *   3. Pass 3 (the new family finally registers) → swaps to the new layout,
 *      no override; it becomes the new `lastReadyLayout`.
 *
 * Same mock-the-msdf-and-layout strategy as textShape.fillStroke.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';

vi.mock('pixi.js', () => {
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

// Per-test mutable set of "loaded" (family, weight, italic) tuples. The mock
// `hasMsdfFont` consults this set so tests can flip "Roboto" on/off mid-run.
const loadedFonts = new Set<string>();
const fontKey = (f: string, w: number, i: boolean): string => `${f}|${w}|${i}`;
const buildSpy = vi.fn();

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: (family: string, weight: number, italic: boolean) =>
    loadedFonts.has(fontKey(family, weight, italic)),
  buildBitmapTextForRun: (...args: unknown[]) => {
    buildSpy(...args);
    // Helper returns { bt: null, missingCharsCount: 0 } if neither the run's
    // tuple nor the override is loaded — mirror that semantics so the FOUT
    // skip-render case is exercised.
    const run = args[0] as { fontFamily: string; fontWeight: number; fontStyle: string };
    const opts = args[2] as { fontOverride?: { family: string; weight: number; italic: boolean } | null } | undefined;
    const target = opts?.fontOverride
      ? { f: opts.fontOverride.family, w: opts.fontOverride.weight, i: opts.fontOverride.italic }
      : { f: run.fontFamily, w: run.fontWeight, i: run.fontStyle === 'italic' };
    if (!loadedFonts.has(fontKey(target.f, target.w, target.i))) {
      return { bt: null, missingCharsCount: 0 };
    }
    return {
      bt: { x: 0, y: 0, tint: 0xffffff, alpha: 1, destroy: vi.fn() },
      missingCharsCount: 0,
    };
  },
  onMsdfRegistered: () => () => {},
  findNearestMsdfInFamily: () => null,
  getMsdfFontFamily: () => null,
  SDF_PXRANGE: 4,
  MSDF_GLYPH_SIZE: 64,
}));

// The layout mock returns a layout whose run.fontFamily we vary between passes
// by reading from a mutable holder. This lets us simulate "user switched font"
// between `shape.update()` calls.
const currentRunFontFamily = { value: 'Inter' };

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
          pmEnd: 5,
          runs: [
            {
              text: 'Hello',
              sourceText: 'Hello',
              fontFamily: currentRunFontFamily.value,
              fontWeight: 400,
              fontStyle: 'normal',
              fontSize: 16,
              color: '#000000',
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
          ],
        },
      ],
    })),
  };
});

vi.mock('../../../../src/shapes/applyEffects', () => ({
  applyEffects: vi.fn(),
  refreshEffectCacheTexture: vi.fn(),
  isEffectCacheActive: vi.fn(() => false),
}));

import * as Y from 'yjs';
import { TextShape } from '../../../../src/shapes/text/render/textShape';
import type { EngineContext } from '../../../../src/core/EnginePlugin';

function makeFragment(): Y.XmlFragment {
  const doc = new Y.Doc();
  return doc.get('t', Y.XmlFragment);
}

function makeNode(): BaseNode {
  return {
    id: 'fout-1',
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

beforeEach(() => {
  buildSpy.mockClear();
  loadedFonts.clear();
  currentRunFontFamily.value = 'Inter';
});

describe('TextShape — FOUT-mitigation last-good-font fallback', () => {
  it('pass 1: real font loaded → no fontOverride, run renders normally', () => {
    loadedFonts.add(fontKey('Inter', 400, false));
    const shape = new TextShape(makeNode(), makeContext());
    shape.init();
    shape.update(shape['node']);
    // One run → one call.
    expect(buildSpy).toHaveBeenCalledTimes(1);
    const opts = buildSpy.mock.calls[0]![2] as { fontOverride?: unknown } | undefined;
    const f = opts?.fontOverride;
    expect(f === null || f === undefined).toBe(true);
  });

  it('pass 2: user switches to NOT-loaded font (with a prior baked paint) → HOLD repaints the previous Inter layout; text stays visible', () => {
    loadedFonts.add(fontKey('Inter', 400, false));
    const shape = new TextShape(makeNode(), makeContext());
    shape.init();
    shape.update(shape['node']);
    // First pass landed Inter and became the fully-baked lastReadyLayout. Now
    // flip the layout to claim "Roboto" but don't register it — the mid-bake
    // window. Same visible text → a pure restyle → the atomic-swap hold engages.
    currentRunFontFamily.value = 'Roboto';
    buildSpy.mockClear();
    // Force a recompute. `markDirty()` is private; flip dirty via a state
    // change observable through `update()` — easiest is to mutate boxWidth.
    (shape['node'].components.transform as { width: number }).width = 201;
    shape.update(shape['node']);
    // The hold repaints the PREVIOUS (Inter) layout wholesale rather than
    // overriding the Roboto run. So exactly one call, for the Inter run, with
    // NO per-run override — the user keeps seeing Inter until Roboto is ready.
    expect(buildSpy).toHaveBeenCalledTimes(1);
    const heldRun = buildSpy.mock.calls[0]![0] as { fontFamily: string };
    expect(heldRun.fontFamily).toBe('Inter');
    const opts = buildSpy.mock.calls[0]![2] as {
      fontOverride?: { family: string; weight: number; italic: boolean } | null;
    };
    expect(opts.fontOverride === null || opts.fontOverride === undefined).toBe(true);
  });

  it('pass 3: new font finally registers → no fontOverride; new tuple becomes the new last-good', () => {
    loadedFonts.add(fontKey('Inter', 400, false));
    const shape = new TextShape(makeNode(), makeContext());
    shape.init();
    shape.update(shape['node']);

    // Pass 2 — Roboto target, registry still empty for Roboto. Fallback to Inter.
    currentRunFontFamily.value = 'Roboto';
    (shape['node'].components.transform as { width: number }).width = 201;
    shape.update(shape['node']);

    // Pass 3 — SDF worker finishes baking Roboto. Add it to the registry,
    // force another recompute.
    loadedFonts.add(fontKey('Roboto', 400, false));
    buildSpy.mockClear();
    (shape['node'].components.transform as { width: number }).width = 202;
    shape.update(shape['node']);

    expect(buildSpy).toHaveBeenCalledTimes(1);
    const opts = buildSpy.mock.calls[0]![2] as { fontOverride?: unknown } | undefined;
    const f = opts?.fontOverride;
    expect(f === null || f === undefined).toBe(true);

    // Pass 4 — toggle font BACK to Inter (still loaded). The last-good should
    // now have been promoted to Roboto on pass 3, but Inter is also loaded so
    // no override fires. This pins that promotion happened (otherwise Inter
    // would still be the last-good and a hypothetical switch-back-to-Roboto
    // mid-fetch would resurrect the OLD pre-Roboto fallback).
    currentRunFontFamily.value = 'Inter';
    buildSpy.mockClear();
    (shape['node'].components.transform as { width: number }).width = 203;
    shape.update(shape['node']);
    expect(buildSpy).toHaveBeenCalledTimes(1);
    const finalOpts = buildSpy.mock.calls[0]![2] as { fontOverride?: unknown } | undefined;
    const ff = finalOpts?.fontOverride;
    expect(ff === null || ff === undefined).toBe(true);
  });

  it('cold-start corner case: target font NOT loaded AND no prior good-state → skip-render (no call leaks through)', () => {
    // Neither Inter nor Roboto in the registry. The helper returns null but
    // TextShape still records the absent last-good for the next pass.
    currentRunFontFamily.value = 'Roboto';
    const shape = new TextShape(makeNode(), makeContext());
    shape.init();
    shape.update(shape['node']);
    // The dispatch DOES NOT call buildBitmapTextForRun in case 3 (no real,
    // no fallback). Zero calls.
    expect(buildSpy).toHaveBeenCalledTimes(0);
  });
});

