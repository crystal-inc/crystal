/**
 * Pins the per-font baseline-alignment math extracted into
 * `render/baselineAlignment.ts`. The load-bearing scenario is a single line
 * with two fonts of DIFFERENT `baseLineOffset`: `computeLineBaselineY` anchors
 * the line's baseline on the first run's font, then `computePerFontTopY`
 * shifts each run's `bt.y` so EVERY font's own baseline lands on that shared y.
 * If this drifts, fallback glyphs sit above/below the surrounding primary
 * glyphs (the pre-fix Inter-under-Lobster bug).
 *
 * PixiJS positions a font's baseline at `bt.y + base * scale` where
 * `base = lineHeight - baseLineOffset` and `scale = fontSize / baseMeasurementFontSize`.
 * The alignment is correct iff, for each run:
 *   computePerFontTopY(run) + (run.font.base * scale) === lineBaselineRefY
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface FakeFont {
  lineHeight: number;
  baseLineOffset: number;
  baseMeasurementFontSize: number;
}

// Per-test font table keyed by the bitmap-font-family string the mocked
// `getMsdfFontFamily` returns. `null` value → "not in Cache yet" (cold start).
const fontTable = new Map<string, FakeFont | null>();

vi.mock('pixi.js', () => ({
  Cache: {
    has: (key: string) => fontTable.get(key) != null,
    get: (key: string) => fontTable.get(key) ?? null,
  },
}));

// getMsdfFontFamily returns the bitmap-font-family for a tuple; we encode the
// tuple as the key so each variant maps to its own font-table entry.
vi.mock('../../../../src/shapes/text/msdf', () => ({
  getMsdfFontFamily: (family: string, weight: number, italic: boolean) =>
    `${family}|${weight}|${italic}`,
}));

// Use the REAL key builder so the Cache key round-trips exactly as production.
vi.mock('../../../../src/shapes/text/keys', () => ({
  msdfBitmapCacheKeyFromFamily: (s: string) => `${s}-bitmap`,
}));

import {
  computeLineBaselineY,
  computePerFontTopY,
  lookupBitmapFont,
} from '../../../../src/shapes/text/render/baselineAlignment';
import type { LayoutRun } from '../../../../src/shapes/text/types';

/** Register a fake font under the family `getMsdfFontFamily` produces for the tuple. */
function registerFont(
  family: string,
  weight: number,
  italic: boolean,
  font: FakeFont | null,
): void {
  fontTable.set(`${family}|${weight}|${italic}-bitmap`, font);
}

function run(
  family: string,
  weight: number,
  italic: boolean,
  fontSize: number,
  blockSize = 20,
): LayoutRun {
  return {
    fontFamily: family,
    fontWeight: weight,
    fontStyle: italic ? 'italic' : 'normal',
    fontSize,
    blockSize,
  } as unknown as LayoutRun;
}

/** Where a font's baseline lands given the run's bt.y. */
function baselineY(font: FakeFont, fontSize: number, btY: number): number {
  const scale = fontSize / font.baseMeasurementFontSize;
  return btY + (font.lineHeight - font.baseLineOffset) * scale;
}

describe('baselineAlignment', () => {
  beforeEach(() => fontTable.clear());

  describe('computeLineBaselineY', () => {
    it('anchors on the first run font: lineTopY + (lineHeight - baseLineOffset) * scale', () => {
      // base = 100 - 20 = 80, scale = 16 / 32 = 0.5 → 80 * 0.5 = 40.
      const font: FakeFont = { lineHeight: 100, baseLineOffset: 20, baseMeasurementFontSize: 32 };
      registerFont('Inter', 400, false, font);
      const line = { runs: [run('Inter', 400, false, 16)], blockSize: 20 };
      expect(computeLineBaselineY(line, 10)).toBe(10 + 40);
    });

    it('falls back to lineTopY + blockSize * 0.8 when the font is not cached', () => {
      registerFont('Inter', 400, false, null); // cold start
      const line = { runs: [run('Inter', 400, false, 16, 25)], blockSize: 25 };
      expect(computeLineBaselineY(line, 5)).toBe(5 + 25 * 0.8);
    });

    it('falls back when the line has no runs', () => {
      const line = { runs: [], blockSize: 30 };
      expect(computeLineBaselineY(line, 0)).toBe(30 * 0.8);
    });
  });

  describe('computePerFontTopY — two fonts, different baseLineOffset, share one baseline', () => {
    // Primary (line anchor) and a fallback with a DIFFERENT baseLineOffset.
    const primary: FakeFont = { lineHeight: 100, baseLineOffset: 20, baseMeasurementFontSize: 50 };
    const fallback: FakeFont = { lineHeight: 120, baseLineOffset: 45, baseMeasurementFontSize: 50 };

    it('the anchor run resolves back to ~lineTopY; the fallback run is shifted so both baselines coincide', () => {
      registerFont('Primary', 400, false, primary);
      registerFont('Fallback', 400, false, fallback);

      const lineTopY = 12;
      const fontSize = 25;
      const primaryRun = run('Primary', 400, false, fontSize);
      const fallbackRun = run('Fallback', 400, false, fontSize);

      const line = { runs: [primaryRun], blockSize: 20 };
      const refY = computeLineBaselineY(line, lineTopY);

      // Anchor run: bt.y should round-trip to lineTopY (the baseline was
      // derived from THIS font), so its baseline lands exactly at refY.
      const primaryTopY = computePerFontTopY(primaryRun, null, refY, lineTopY);
      expect(primaryTopY).toBeCloseTo(lineTopY, 10);
      expect(baselineY(primary, fontSize, primaryTopY)).toBeCloseTo(refY, 10);

      // Fallback run: DIFFERENT baseLineOffset → DIFFERENT bt.y, but its
      // baseline must still coincide with refY. This is the whole point of
      // the helper — without the shift, the fallback would sit off-baseline.
      const fallbackTopY = computePerFontTopY(fallbackRun, null, refY, lineTopY);
      expect(baselineY(fallback, fontSize, fallbackTopY)).toBeCloseTo(refY, 10);

      // And the two bt.y values genuinely differ (the fonts have distinct
      // baseLineOffset) — guards against a no-op extraction.
      expect(fallbackTopY).not.toBeCloseTo(primaryTopY, 5);
    });

    it('fontOverride wins over the run tuple when resolving the font', () => {
      // Run claims Fallback, but override points at Primary → Primary metrics used.
      registerFont('Primary', 400, false, primary);
      const fallbackRun = run('Fallback', 400, false, 25);
      const refY = 100;
      const lineTopY = 0;
      const overridden = computePerFontTopY(
        fallbackRun,
        { family: 'Primary', weight: 400, italic: false },
        refY,
        lineTopY,
      );
      expect(baselineY(primary, 25, overridden)).toBeCloseTo(refY, 10);
    });

    it('falls back to defaultLineTopY when the resolved font is not cached', () => {
      registerFont('Ghost', 400, false, null);
      const ghostRun = run('Ghost', 400, false, 16);
      expect(computePerFontTopY(ghostRun, null, 999, 42)).toBe(42);
    });
  });

  describe('lookupBitmapFont', () => {
    it('returns the cached font or null when the bake has not landed', () => {
      const font: FakeFont = { lineHeight: 50, baseLineOffset: 10, baseMeasurementFontSize: 50 };
      fontTable.set('Some-Family-bitmap', font);
      expect(lookupBitmapFont('Some-Family')).toBe(font);
      expect(lookupBitmapFont('Absent-Family')).toBeNull();
    });
  });
});
