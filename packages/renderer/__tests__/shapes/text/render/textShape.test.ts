import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Recompute-preemption + onDestroy-mid-recompute coverage lives in the
 * Playwright suite — pinning those flows at the unit-test boundary required
 * a harfbuzzjs + EngineContext mock chain past the maintenance threshold.
 * This file pins the per-run MSDF dispatch contract instead.
 *
 * Per-run MSDF dispatch contract.
 *
 * The dispatch in `TextShape.buildSprites` is:
 *
 *     if (hasMsdfFont(run.fontFamily, run.fontWeight, italic)) {
 *       const bt = buildBitmapTextForRun(run, { x, y });
 *       if (bt) sprites.push(bt);
 *       else missingFontInThisPass = true;
 *     } else {
 *       missingFontInThisPass = true;
 *     }
 *
 * Both helpers come from `../msdf`. The full `buildSprites()` integration
 * test isn't reachable here (harfbuzzjs + EngineContext mock chain too large
 * — see the skipped tests above), so we pin the contract at the helper
 * boundary instead: with Inter registered after the SDF worker bakes,
 * the predicate MUST be `true` and the helper MUST return a real
 * `BitmapText`. With the registry empty the predicate is `false` and the
 * helper returns `null` — TextShape produces no sprite for the run that
 * frame; the next recompute (fired when the SDF worker bakes and the
 * BitmapFont registers) repaints it.
 *
 * If any of these contracts shift — `hasMsdfFont` renamed, the registry
 * lookup key changes, `buildBitmapTextForRun` returns a plain Container —
 * the dispatch in `textShape.ts` silently breaks without a test failing.
 * This suite catches that regression at the unit-test boundary.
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
  return {
    BitmapText: FakeBitmapText,
    Cache: { has: () => false, get: () => null },
  };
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

describe('TextShape — Inter routes to MSDF', () => {
  beforeEach(() => clearMsdfRegistry());

  it('with Inter registered, the dispatch predicate matches AND the helper returns a BitmapText', () => {
    // Mirror what the SDF worker bake pipeline does after a successful bake.
    registerMsdfFont({
      family: 'Inter',
      weight: 400,
      italic: false,
      bitmapFontFamily: 'Inter-Regular',
    });

    // The dispatch's `if` condition.
    expect(hasMsdfFont(interRun.fontFamily, interRun.fontWeight, false)).toBe(true);

    // The dispatch's body — returns a BitmapText that gets pushed onto
    // `sprites[]`. `missingCharsCount` reports per-codepoint coverage —
    // 0 here because the FakeBitmapText mock doesn't surface a chars dict
    // (Cache.has returns false in this test environment).
    const { bt, missingCharsCount } = buildBitmapTextForRun(interRun, { x: 10, y: 20 });
    expect(bt).toBeInstanceOf(BitmapText);
    expect(bt!.x).toBe(10);
    expect(bt!.y).toBe(20);
    expect(missingCharsCount).toBe(0);
  });

  it('with the registry empty, the dispatch produces no sprite (run paints next frame after SDF worker bakes)', () => {
    // Without registerMsdfFont, the predicate is false → TextShape produces
    // no sprite for this run AND flags `missingFontInThisPass`. The next
    // onUpdate (fired when the SDF worker finishes and registers the
    // BitmapFont) forces a recompute that repaints the run.
    expect(hasMsdfFont(interRun.fontFamily, interRun.fontWeight, false)).toBe(false);

    // And the helper itself returns `bt: null` — the defensive `if (bt)` check
    // catches a stale `hasMsdfFont === true` that slipped past (race-
    // condition guard between predicate read and registry mutation).
    const { bt } = buildBitmapTextForRun(interRun, { x: 0, y: 0 });
    expect(bt).toBeNull();
  });

  it('Inter italic + bold variants key independently on the registry', () => {
    // `bootstrapInterFromMsdf` registers each Inter variant (Regular /
    // Italic / Bold / BoldItalic) as its own entry. The dispatch must
    // distinguish them so an italic run doesn't pick up the regular
    // face's BitmapFont.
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
