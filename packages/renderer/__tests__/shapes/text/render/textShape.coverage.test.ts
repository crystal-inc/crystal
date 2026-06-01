/**
 * Bug B regression: TextShape must latch `hasMissingFontRuns` when
 * `buildBitmapTextForRun` reports `missingCharsCount > 0`, even when
 * `hasMsdfFont` returned true.
 *
 * Background: `hasMsdfFont(family, weight, italic)` only reports whether the
 * slot has SOMETHING registered — it doesn't probe `font.chars` for
 * per-codepoint coverage. The static Inter atlas covers Basic Latin only;
 * typing `ą` lands `hasMsdfFont === true` but `font.chars[ą]` is undefined.
 * Without the per-codepoint check inside the dispatch, TextShape would set
 * `hasMissingFontRuns = false` and the next `onUpdate` would skip the
 * recompute that eventually paints the appended glyph.
 *
 * Strategy: mock `buildBitmapTextForRun` to surface a controllable
 * `missingCharsCount`. Verify that with `missingCharsCount > 0`, the next
 * `onUpdate` (fired without a state change) still re-runs `buildSprites`.
 * When `missingCharsCount === 0`, the next `onUpdate` short-circuits.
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
    Cache: { has: () => false, get: () => null },
  };
});

// Holder lets each test flip the next call's missingCharsCount before
// triggering an update.
const probeState = { nextMissingCharsCount: 0 };
const buildSpy = vi.fn();

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: () => true,
  buildBitmapTextForRun: (...args: unknown[]) => {
    buildSpy(...args);
    const missing = probeState.nextMissingCharsCount;
    return {
      bt: { x: 0, y: 0, tint: 0xffffff, alpha: 1, destroy: vi.fn() },
      missingCharsCount: missing,
    };
  },
  onMsdfRegistered: () => () => {},
  findNearestMsdfInFamily: () => null,
  getMsdfFontFamily: () => null,
  SDF_PXRANGE: 4,
  MSDF_GLYPH_SIZE: 64,
}));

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
          pmEnd: 4,
          runs: [
            {
              text: 'abcd',
              sourceText: 'abcd',
              fontFamily: 'Inter',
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
              pmEnd: 4,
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
    id: 'coverage-1',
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
  probeState.nextMissingCharsCount = 0;
});

describe('TextShape — per-codepoint coverage latches hasMissingFontRuns', () => {
  it('with missingCharsCount > 0, the next onUpdate re-runs buildSprites even without state change', () => {
    // Pass 1 — missing chars reported. Pass 2 — calling shape.update WITHOUT
    // any state mutation must still hit the dispatch (because dirty is
    // latched true via hasMissingFontRuns).
    probeState.nextMissingCharsCount = 1;
    const shape = new TextShape(makeNode(), makeContext());
    shape.init(); // onCreate now paints on creation → build #1 (sets the latch).
    shape.update(shape['node']); // latch forces a rebuild w/o state change → build #2.
    expect(buildSpy).toHaveBeenCalledTimes(2);

    // Pass 2 — simulate the bake/append landing. Coverage now complete.
    probeState.nextMissingCharsCount = 0;
    shape.update(shape['node']);
    // Without the per-codepoint latch, this update would not have called
    // buildSpy again (state unchanged, dirty false). With the latch, the prior
    // pass's missingCharsCount=1 forces dirty=true on this update → build #3.
    expect(buildSpy).toHaveBeenCalledTimes(3);
  });

  it('with missingCharsCount === 0 throughout, the next onUpdate short-circuits (no extra dispatch)', () => {
    // Sanity check: when coverage is complete, TextShape does NOT keep
    // recomputing — that'd burn CPU on every frame.
    probeState.nextMissingCharsCount = 0;
    const shape = new TextShape(makeNode(), makeContext());
    shape.init();
    shape.update(shape['node']);
    expect(buildSpy).toHaveBeenCalledTimes(1);

    // No state change, no missing chars latched → no extra dispatch.
    shape.update(shape['node']);
    expect(buildSpy).toHaveBeenCalledTimes(1);
  });
});
