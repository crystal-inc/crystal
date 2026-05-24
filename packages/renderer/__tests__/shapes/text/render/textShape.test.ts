import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * TextShape recompute + cleanup unit-test placeholders.
 *
 * The orchestration we want to pin (concurrent-recompute preemption and
 * onDestroy-after-recompute cleanup) crosses TextShape → engine context →
 * TextAtlasService → CanvasKit → BaseShape, plus real Y.XmlFragment input
 * for `layoutTextDoc`. Mocking the full chain runs well past the ~200-line
 * threshold past which the unit-test boundary is the wrong tool — at that
 * size the test becomes a fixture-maintenance liability without catching
 * regressions a real engine integration would also catch.
 *
 * Coverage source of truth for these flows is the Playwright suite
 * (`apps/web/e2e/text-*`), which exercises the same code paths with a real
 * CanvasEngine + real CanvasKit + real Yjs doc.
 *
 * Tracked as a deferred follow-up in `textShape.ts` alongside the other
 * "could land in a follow-on PR" items.
 */
describe('TextShape', () => {
  it.skip('recompute preemption: stale build does not commit sprites — needs full engine mock', () => {
    // Intended assertion: two concurrent recompute() calls — only the second
    // call's sprites end up on `textContainer`. The first call's sprites are
    // destroyed mid-build when its `myToken !== this.recomputeToken` check
    // fires.
  });

  it.skip('onDestroy cleanup: in-flight recompute leaves nothing behind — needs full engine mock', () => {
    // Intended assertion: trigger recompute(), call destroy() while the
    // recompute is still awaiting Skia, then verify `currentSprites` is
    // empty and `textContainer.children.length` is 0.
  });
});

/**
 * Stage C cutover assertion — Inter routes through the MSDF pipeline.
 *
 * The per-run dispatch in `TextShape.buildSprites` (see
 * `src/shapes/text/render/textShape.ts` lines 459-474) is:
 *
 *     if (hasMsdfFont(run.fontFamily, run.fontWeight, italic)) {
 *       const bt = buildBitmapTextForRun(run, { x, y });
 *       if (bt) { sprites.push(bt); ...continue; }
 *     }
 *     // else: fall through to per-glyph Sprite + Skia atlas
 *
 * Both helpers come from `../msdf`. The full `buildSprites()` integration
 * test isn't reachable here (atlas/CanvasKit/EngineContext mock chain too
 * large — see the skipped tests above), so we pin the contract at the
 * helper boundary instead: with Inter registered the way
 * `bootstrapMsdfFonts` does, the same predicate the dispatch reads MUST
 * be `true`, and the helper the dispatch then calls MUST return a real
 * `BitmapText`. Conversely, with the registry empty the predicate is
 * `false` and the helper returns `null` (signaling the fall-through).
 *
 * If any of these contracts shift — `hasMsdfFont` renamed, the registry
 * lookup key changes, `buildBitmapTextForRun` returns a plain Container
 * — the dispatch in `textShape.ts` silently falls through to the bitmap
 * path for Inter and Stage C is broken without a test failing. This
 * suite catches that regression at the unit-test boundary.
 */
vi.mock('pixi.js', () => {
  class FakeBitmapText {
    constructor(public opts: unknown) {}
    x = 0;
    y = 0;
    tint = 0xffffff;
    alpha = 1;
    destroy = vi.fn();
  }
  return { BitmapText: FakeBitmapText };
});

import { BitmapText } from 'pixi.js';
import {
  hasMsdfFont,
  registerMsdfFont,
  clearMsdfRegistry,
  buildBitmapTextForRun,
} from '../../../../src/shapes/text/msdf';
import type { LayoutRun } from '../../../../src/shapes/text/types';

const interRun: LayoutRun = {
  text: 'Hello',
  fontFamily: 'Inter',
  fontWeight: 400,
  fontStyle: 'normal',
  fontSize: 16,
  color: '#000000',
  letterSpacing: 0,
  // Layout fields supplied for the type — buildBitmapTextForRun ignores them.
  inlineSize: 40,
  pmStart: 0,
  pmEnd: 5,
} as unknown as LayoutRun;

describe('TextShape Stage C — Inter routes to MSDF', () => {
  beforeEach(() => clearMsdfRegistry());

  it('with Inter registered, the dispatch predicate matches AND the helper returns a BitmapText', () => {
    // Mirror what bootstrapMsdfFonts does at app boot.
    registerMsdfFont({
      family: 'Inter',
      weight: 400,
      italic: false,
      bitmapFontFamily: 'Inter-Regular',
    });

    // The dispatch's `if` condition in textShape.ts line 464.
    expect(hasMsdfFont(interRun.fontFamily, interRun.fontWeight, false)).toBe(true);

    // The dispatch's body in textShape.ts line 465 — returns a BitmapText that
    // gets pushed onto `sprites[]` and short-circuits the per-glyph path.
    const bt = buildBitmapTextForRun(interRun, { x: 10, y: 20 });
    expect(bt).toBeInstanceOf(BitmapText);
    expect(bt!.x).toBe(10);
    expect(bt!.y).toBe(20);
  });

  it('with the registry empty, the dispatch predicate is false (Inter falls through to bitmap path)', () => {
    // Without registerMsdfFont, the `if (hasMsdfFont(...))` branch in
    // textShape.ts never enters and runs flow into the Skia/atlas path
    // unchanged. Pinning this guarantees no other module silently
    // populates the registry behind the test's back.
    expect(hasMsdfFont(interRun.fontFamily, interRun.fontWeight, false)).toBe(false);

    // And the helper itself returns null — the defensive `if (bt)` check
    // in textShape.ts line 466 then falls through to the bitmap path even
    // if a stale `hasMsdfFont === true` slipped past (race-condition guard).
    const bt = buildBitmapTextForRun(interRun, { x: 0, y: 0 });
    expect(bt).toBeNull();
  });

  it('Inter italic + bold variants key independently on the registry', () => {
    // Stage C registers each Inter variant (Regular / Italic / Bold /
    // BoldItalic) as its own entry. The dispatch must distinguish them so
    // an italic run doesn't pick up the regular face's BitmapFont.
    registerMsdfFont({
      family: 'Inter',
      weight: 400,
      italic: false,
      bitmapFontFamily: 'Inter-Regular',
    });
    registerMsdfFont({
      family: 'Inter',
      weight: 700,
      italic: true,
      bitmapFontFamily: 'Inter-BoldItalic',
    });

    expect(hasMsdfFont('Inter', 400, false)).toBe(true);
    expect(hasMsdfFont('Inter', 700, true)).toBe(true);
    // Variants NOT registered must remain false — otherwise the dispatch
    // would route a Bold-non-italic run through a face that isn't loaded.
    expect(hasMsdfFont('Inter', 700, false)).toBe(false);
    expect(hasMsdfFont('Inter', 400, true)).toBe(false);
  });
});
