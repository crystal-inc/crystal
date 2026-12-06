import { it, fc } from '@fast-check/vitest';
import { expect, describe } from 'vitest';
import {
  roundTrip,
  type RoundTripResult,
  sceneDigest,
  degradationCodes,
  allDegradationsTolerated,
  textRunsOf,
  TOLERATED_ROUND_TRIP_DEGRADATIONS,
} from './_roundTrip';
import {
  colorArb,
  dimArb,
  radiusArb,
  strokeWidthArb,
  solidRectSvg,
  ellipseSvg,
  pathSvg,
  polygonSvg,
  groupSvg,
  roundedRectSvg,
  uniformStrokeSvg,
  linearGradientSvg,
  radialGradientSvg,
  dropShadowSvg,
  mixedTextSvg,
} from './_fixtures';

/**
 * Semantic import→export→import→export round-trip property (Task 5.10e).
 *
 * For each fixed-structure fixture across the SUPPORTED feature set — fuzzed over
 * sizes/colours/counts — the loop must:
 *   1. introduce NO fidelity loss beyond the EXPLICIT tolerated allow-list
 *      ({@link TOLERATED_ROUND_TRIP_DEGRADATIONS}); a new untolerated degradation
 *      FAILS the property (never-silent regression guard);
 *   2. converge to a SEMANTICALLY-EQUAL scene — the 2nd round's visible content
 *      (painted-leaf world bounds + paints, text runs + marks) equals the 1st's.
 *      Compared as a semantic digest, NOT as raw SVG: the SVG round trip is NOT a
 *      byte fixed point by design (a fill-less root frame emits an invisible
 *      `fill="none"` rect that re-imports as a path, and a frame demotes to a
 *      group nesting one level deeper each round) — but the VISIBLE, painted
 *      content is stable, which is what "semantically equal" means;
 *   3. keep the SAME loss across rounds (the tolerated loss is idempotent, not
 *      accumulating).
 *
 * The tolerated set is asserted non-empty here so the guard can never silently
 * degrade to "tolerate everything".
 */

const NUM_RUNS = 40;

/** Full geometry/paint round-trip assertions: convergence of the visible scene. */
function assertGeometryConverges(rt: RoundTripResult): void {
  // (1) no NEW loss beyond the tolerated set, on BOTH rounds.
  expect(allDegradationsTolerated(rt.report1)).toBe(true);
  expect(allDegradationsTolerated(rt.report2)).toBe(true);
  // (3) the loss is stable across rounds (same codes).
  expect(degradationCodes(rt.report1)).toEqual(degradationCodes(rt.report2));
  // (2) the visible scene converges — import→export→import→export yields the same
  // painted content (a semantically-equal scene).
  const d1 = sceneDigest(rt.graph1, rt.rootId1);
  const d2 = sceneDigest(rt.graph2, rt.rootId2);
  expect(d2).toEqual(d1);
}

describe('SVG round-trip — the tolerated allow-list is explicit + non-empty', () => {
  it('names every tolerated degradation (guard against tolerate-everything)', () => {
    expect(TOLERATED_ROUND_TRIP_DEGRADATIONS.size).toBeGreaterThan(0);
    expect(TOLERATED_ROUND_TRIP_DEGRADATIONS.has('text-unpositioned')).toBe(true);
    expect(TOLERATED_ROUND_TRIP_DEGRADATIONS.has('angular-gradient-flattened')).toBe(true);
  });
});

describe('SVG round-trip — supported geometry + paint converge with no new loss', () => {
  it.prop([dimArb, dimArb, dimArb, colorArb], { numRuns: NUM_RUNS })(
    'solid-fill rect',
    async (w, rw, rh, fill) => {
      const svg0 = solidRectSvg({ w: w + rw + 10, h: rw + rh + 10, rw, rh, fill });
      const rt = await roundTrip(svg0);
      // the fill colour survives the first import→export…
      expect(rt.svg1).toContain(`fill="${fill}"`);
      assertGeometryConverges(rt);
    },
  );

  it.prop([dimArb, dimArb, colorArb], { numRuns: NUM_RUNS })('ellipse', async (w, h, fill) => {
    assertGeometryConverges(await roundTrip(ellipseSvg({ w: w + 10, h: h + 10, fill })));
  });

  it.prop([dimArb, dimArb, colorArb], { numRuns: NUM_RUNS })('closed path', async (a, b, fill) => {
    assertGeometryConverges(await roundTrip(pathSvg({ w: a + 10, h: b + 10, a, b, fill })));
  });

  it.prop([dimArb, dimArb, colorArb], { numRuns: NUM_RUNS })('polygon', async (w, h, fill) => {
    assertGeometryConverges(await roundTrip(polygonSvg({ w: w + 10, h: h + 10, fill })));
  });

  it.prop([dimArb, dimArb, colorArb], { numRuns: NUM_RUNS })('nested group transform', async (rw, rh, fill) => {
    assertGeometryConverges(await roundTrip(groupSvg({ w: rw + 60, h: rh + 60, dx: 20, dy: 25, rw, rh, fill })));
  });

  it.prop([dimArb, dimArb, radiusArb, colorArb], { numRuns: NUM_RUNS })(
    'rounded rect (corner radius)',
    async (rw, rh, r, fill) => {
      assertGeometryConverges(await roundTrip(roundedRectSvg({ w: rw + 20, h: rh + 20, rw, rh, r, fill })));
    },
  );

  it.prop([dimArb, dimArb, strokeWidthArb, colorArb], { numRuns: NUM_RUNS })(
    'uniform stroke',
    async (rw, rh, width, stroke) => {
      assertGeometryConverges(await roundTrip(uniformStrokeSvg({ w: rw + 30, h: rh + 30, rw, rh, stroke, width })));
    },
  );

  it.prop([dimArb, dimArb, fc.array(colorArb, { minLength: 2, maxLength: 4 })], { numRuns: NUM_RUNS })(
    'linear gradient',
    async (w, h, colors) => {
      const svg0 = linearGradientSvg({ w: w + 10, h: h + 10, colors });
      const rt = await roundTrip(svg0);
      expect(rt.svg1).toContain('<linearGradient');
      assertGeometryConverges(rt);
    },
  );

  it.prop([dimArb, dimArb, fc.array(colorArb, { minLength: 2, maxLength: 4 })], { numRuns: NUM_RUNS })(
    'radial gradient',
    async (w, h, colors) => {
      const svg0 = radialGradientSvg({ w: w + 10, h: h + 10, colors });
      const rt = await roundTrip(svg0);
      expect(rt.svg1).toContain('<radialGradient');
      assertGeometryConverges(rt);
    },
  );

  it.prop([dimArb, dimArb, coordSmall(), coordSmall(), colorArb], { numRuns: NUM_RUNS })(
    'drop-shadow effect',
    async (rw, rh, dx, dy, fill) => {
      const svg0 = dropShadowSvg({ w: rw + 40, h: rh + 40, rw, rh, fill, dx, dy });
      const rt = await roundTrip(svg0);
      // the drop shadow round-trips as a faithful filter — no degradation.
      expect(degradationCodes(rt.report1)).toEqual([]);
      assertGeometryConverges(rt);
    },
  );
});

describe('SVG round-trip — native text runs converge (marks preserved, box coarse)', () => {
  it.prop([dimArb, dimArb, colorArb, colorArb], { numRuns: NUM_RUNS })(
    'mixed bold/normal runs keep their marks across the round trip',
    async (w, h, boldColor, normalColor) => {
      const svg0 = mixedTextSvg({ w: w + 60, h: h + 40, boldColor, normalColor });
      const rt = await roundTrip(svg0);

      // (1) the only tolerated text loss is the coarse box (text-unpositioned).
      expect(allDegradationsTolerated(rt.report1)).toBe(true);
      expect(degradationCodes(rt.report1)).toEqual(['text-unpositioned']);

      // both runs' colours survive the first import→export (the low-hanging fix).
      expect(rt.svg1).toContain(`fill="${boldColor}"`);
      expect(rt.svg1).toContain(`fill="${normalColor}"`);

      // (2)+(3) the runs + their marks converge — import→export→import→export is a
      // fixed point at the run level (the box position is a tolerated coarse loss).
      const runs1 = textRunsOf(rt.graph1, rt.rootId1);
      const runs2 = textRunsOf(rt.graph2, rt.rootId2);
      expect(runs2).toEqual(runs1);
      expect(runs1.map((r) => r.text)).toEqual(['Bold', 'Normal']);
    },
  );
});

/** Small non-negative offsets for the drop-shadow dx/dy. */
function coordSmall(): fc.Arbitrary<number> {
  return fc.integer({ min: 0, max: 6 });
}
