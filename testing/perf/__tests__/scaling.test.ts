import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  allowedBand,
  evaluateScalingSeries,
  loadScalingGates,
  runScalingGate,
  sumMetricAcrossPhases,
  type ScalingGate,
  type ScalingPoint,
} from '../src/gates/scaling';
import { runScenario } from '../src/metrics/collect';
import { SCENE_MANIFEST } from '../src/scene/sceneManifest';
import type { Script } from '../src/script/types';

const SCRIPTS_DIR = resolve(import.meta.dirname, '../scripts');
const GATES_PATH = resolve(import.meta.dirname, '../gates.json');

function readScript(id: string): Script {
  return JSON.parse(readFileSync(resolve(SCRIPTS_DIR, `${id}.json`), 'utf8')) as Script;
}

function point(scene: string, value: number): ScalingPoint {
  return { scene, nodeCount: SCENE_MANIFEST[scene]!.nodeCount, value };
}

// ---------------------------------------------------------------------------
// allowedBand — pure band arithmetic. Per the task brief.
// ---------------------------------------------------------------------------

describe('allowedBand', () => {
  it('permits no growth for O(1)', () => {
    const band = allowedBand('O(1)', 10, 1.3);
    expect(band.max).toBeCloseTo(1.3, 5);
    expect(band.min).toBeCloseTo(1 / 1.3, 5);
  });

  it('expects proportional growth for O(n)', () => {
    const band = allowedBand('O(n)', 10, 1.3);
    expect(band.max).toBeCloseTo(13, 5);
    expect(band.min).toBeCloseTo(10 / 1.3, 5);
  });

  it('expects quadratic growth for O(n^2)', () => {
    expect(allowedBand('O(n^2)', 10, 1.3).max).toBeCloseTo(130, 5);
  });

  it('expects logarithmic growth for O(log n)', () => {
    const band = allowedBand('O(log n)', 8, 1.3); // log2(8) = 3
    expect(band.max).toBeCloseTo(3.9, 5);
    expect(band.min).toBeCloseTo(3 / 1.3, 5);
  });

  it('expects n log n growth for O(n log n)', () => {
    const band = allowedBand('O(n log n)', 8, 1.3); // 8 * log2(8) = 24
    expect(band.max).toBeCloseTo(31.2, 5);
  });

  it('guards a same-size comparison (sizeRatio 1) against a nonsensical log2(1) === 0 demand', () => {
    // log2(1) === 0 — without the `|| 1` guard in GROWTH['O(log n)'], a
    // same-size comparison would demand the metric shrink to nothing.
    const band = allowedBand('O(log n)', 1, 1.3);
    expect(band.max).toBeCloseTo(1.3, 5);
    expect(band.min).toBeCloseTo(1 / 1.3, 5);
  });
});

// ---------------------------------------------------------------------------
// evaluateScalingSeries — the pure verdict function. Synthetic points, no
// scenario execution, so these run in milliseconds and pin the exact
// pass/fail boundary the way `allowedBand` alone cannot (a real ratio has to
// clear BOTH the band arithmetic and the point-alignment/ordering checks).
// ---------------------------------------------------------------------------

describe('evaluateScalingSeries — the mechanism can PASS and can FAIL', () => {
  const flatGate: ScalingGate = {
    metric: 'effectiveSceneGraph',
    script: 'marquee',
    scenes: ['mixed-1506', 'mixed-4506'],
    expected: 'O(1)',
    tolerance: 1.3,
  };

  it('passes when the measured value genuinely does not grow', () => {
    const verdict = evaluateScalingSeries(flatGate, [point('mixed-1506', 12), point('mixed-4506', 12)]);
    expect(verdict.pass).toBe(true);
    expect(verdict.checks).toHaveLength(1);
    expect(verdict.checks[0]!.valueRatio).toBeCloseTo(1, 5);
    expect(verdict.checks[0]!.pass).toBe(true);
  });

  it('FAILS when a value declared O(1) actually grows with scene size — proving the gate can catch a regression', () => {
    // Synthetic numbers, chosen to match a real measurement this task took
    // (resolveSceneTarget/marquee — see the task report's correction): a
    // metric that grows almost exactly in proportion to node count. That
    // specific measurement turned out to be a SCENARIO ARTEFACT, not a
    // regression (a fixed-footprint marquee selects ~all of both scenes
    // tested — see "The marquee/resolveSceneTarget confound" in the task
    // report and README), so it is reused here purely as a plausible
    // magnitude for the arithmetic, not as a claim about the product.
    // sizeRatio here is 4506/1506 ≈ 2.992; a value that also roughly
    // triples is nowhere near the O(1) band [1/1.3, 1.3] ≈ [0.77, 1.3].
    const verdict = evaluateScalingSeries(flatGate, [point('mixed-1506', 2010), point('mixed-4506', 6010)]);
    expect(verdict.pass).toBe(false);
    expect(verdict.checks[0]!.pass).toBe(false);
    expect(verdict.checks[0]!.valueRatio).toBeGreaterThan(flatGate.tolerance);
  });

  it('sits exactly on the upper edge of the band and passes (boundary is inclusive)', () => {
    const sizeRatio = SCENE_MANIFEST['mixed-4506']!.nodeCount / SCENE_MANIFEST['mixed-1506']!.nodeCount;
    const band = allowedBand('O(1)', sizeRatio, 1.3);
    const verdict = evaluateScalingSeries(flatGate, [point('mixed-1506', 100), point('mixed-4506', 100 * band.max)]);
    expect(verdict.checks[0]!.pass).toBe(true);
  });

  it('one unit past the upper edge of the band fails', () => {
    const sizeRatio = SCENE_MANIFEST['mixed-4506']!.nodeCount / SCENE_MANIFEST['mixed-1506']!.nodeCount;
    const band = allowedBand('O(1)', sizeRatio, 1.3);
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 100),
      point('mixed-4506', 100 * band.max + 0.01),
    ]);
    expect(verdict.checks[0]!.pass).toBe(false);
  });

  it('a linear metric declared O(n) passes when it genuinely tracks node count', () => {
    // Same synthetic numbers as above, reused for the same reason.
    const linearGate: ScalingGate = { ...flatGate, metric: 'resolveSceneTarget', expected: 'O(n)' };
    const verdict = evaluateScalingSeries(linearGate, [point('mixed-1506', 2010), point('mixed-4506', 6010)]);
    expect(verdict.pass).toBe(true); // 6010/2010 ≈ 2.99 ≈ the sizeRatio itself
  });

  it('checks EVERY adjacent pair across three scenes — a regression on only the second hop still fails the gate', () => {
    const threeSceneGate: ScalingGate = { ...flatGate, scenes: ['mixed-1506', 'mixed-4506', 'mixed-15006'] };
    const verdict = evaluateScalingSeries(threeSceneGate, [
      point('mixed-1506', 10),
      point('mixed-4506', 10), // flat: 1506 -> 4506 passes
      point('mixed-15006', 40), // NOT flat: 4506 -> 15006 quadruples
    ]);
    expect(verdict.checks).toHaveLength(2);
    expect(verdict.checks[0]!.pass).toBe(true);
    expect(verdict.checks[1]!.pass).toBe(false);
    expect(verdict.pass).toBe(false); // one failing hop fails the whole gate
  });

  it('a zero-to-zero baseline is flat and passes trivially', () => {
    const verdict = evaluateScalingSeries(flatGate, [point('mixed-1506', 0), point('mixed-4506', 0)]);
    expect(verdict.checks[0]!.valueRatio).toBe(1);
    expect(verdict.pass).toBe(true);
  });

  it('a zero baseline growing to anything nonzero is infinite relative growth and fails any finite class', () => {
    const verdict = evaluateScalingSeries(flatGate, [point('mixed-1506', 0), point('mixed-4506', 1)]);
    expect(verdict.checks[0]!.valueRatio).toBe(Number.POSITIVE_INFINITY);
    expect(verdict.pass).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Declaration validation — a gate must fail LOUDLY, not silently skip or
// silently pass, on every malformed or unmeasurable declaration.
// ---------------------------------------------------------------------------

describe('a gate declaration fails loudly rather than silently skipping', () => {
  const base: ScalingGate = {
    metric: 'effectiveSceneGraph',
    script: 'marquee',
    scenes: ['mixed-1506', 'mixed-4506'],
    expected: 'O(1)',
    tolerance: 1.3,
  };

  it('throws for a metric outside the closed PerfMetric set', () => {
    expect(() => evaluateScalingSeries({ ...base, metric: 'notAMetric' }, [])).toThrow(/not a known PerfMetric/);
  });

  for (const unavailable of ['geometryPatches', 'geometryPasses', 'dirtyNodes', 'dirtyTouches']) {
    it(`throws when declared on the structurally-unavailable metric "${unavailable}"`, () => {
      expect(() => evaluateScalingSeries({ ...base, metric: unavailable }, [])).toThrow(
        /structurally unavailable/,
      );
    });
  }

  it('throws for an unknown complexity class', () => {
    expect(() => evaluateScalingSeries({ ...base, expected: 'O(n!)' as never }, [])).toThrow(
      /not a known ComplexityClass/,
    );
  });

  it('throws for a tolerance that is not > 1', () => {
    expect(() => evaluateScalingSeries({ ...base, tolerance: 1 }, [])).toThrow(/tolerance must be/);
    expect(() => evaluateScalingSeries({ ...base, tolerance: 0.5 }, [])).toThrow(/tolerance must be/);
  });

  it('throws for fewer than two scenes', () => {
    expect(() => evaluateScalingSeries({ ...base, scenes: ['mixed-1506'] }, [])).toThrow(
      /at least two scenes/,
    );
  });

  it('throws for an unknown scene id', () => {
    expect(() => evaluateScalingSeries({ ...base, scenes: ['mixed-1506', 'mixed-999-nonexistent'] }, [])).toThrow(
      /unknown scene/,
    );
  });

  it('throws when the point series does not match the declared scenes', () => {
    expect(() => evaluateScalingSeries(base, [point('mixed-1506', 1)])).toThrow(/expected 2 points/);
  });

  it('throws when a point is out of order relative to gate.scenes', () => {
    expect(() =>
      evaluateScalingSeries(base, [point('mixed-4506', 1), point('mixed-1506', 1)]),
    ).toThrow(/point 0 is scene/);
  });

  it('runScalingGate throws for a script id with no committed file', async () => {
    await expect(runScalingGate({ ...base, script: 'does-not-exist-as-a-script' })).rejects.toThrow(
      /no script "does-not-exist-as-a-script\.json"/,
    );
  });
});

// ---------------------------------------------------------------------------
// gates.json — the committed declarations must parse, validate, and name
// real scripts and scenes. Fast: no scenario execution.
// ---------------------------------------------------------------------------

describe('gates.json', () => {
  it('loads and validates every committed gate', () => {
    const gates = loadScalingGates(GATES_PATH);
    expect(gates.length).toBeGreaterThanOrEqual(2); // the brief's floor: "start with two"
    for (const gate of gates) {
      expect(gate.scenes.length).toBeGreaterThanOrEqual(2);
      expect(gate.tolerance).toBeGreaterThan(1);
    }
  });

  it('rejects a gates file that is not a JSON array', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-gates-'));
    try {
      const path = join(dir, 'gates.json');
      writeFileSync(path, JSON.stringify({ metric: 'effectiveSceneGraph' }));
      expect(() => loadScalingGates(path)).toThrow(/expected a JSON array/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a gate entry missing a required field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-gates-'));
    try {
      const path = join(dir, 'gates.json');
      writeFileSync(
        path,
        JSON.stringify([
          { metric: 'effectiveSceneGraph', script: 'marquee', scenes: ['mixed-1506', 'mixed-4506'], expected: 'O(1)' /* tolerance missing */ },
        ]),
      );
      expect(() => loadScalingGates(path)).toThrow(/"tolerance" must be a number/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Real scenario execution — this is the part the plan's task-12 brief
// omitted: the declared gates have to actually RUN against `runScenario` and
// have their measured ratio checked against the band, not merely be
// arithmetic-tested in isolation. See task-12-report.md for full numbers and
// wall-clock.
// ---------------------------------------------------------------------------

describe('real scenario execution', () => {
  /**
   * `marquee`'s own script targets `mixed-15006` ("half the scene" is only
   * meaningful at that size — see below) but its pointer/camera coordinates
   * are absolute, so re-pointing `opts.scene` at a smaller "mixed" scene is
   * mechanically valid: `buildMixed` / `buildBenchScene` share the same
   * `place(i)` grid and the same LCG seed, so the region this drag sweeps is
   * byte-identical across scene sizes — only how much MORE scene exists
   * off-screen differs.
   *
   * CORRECTED (task-12 fix round 1 — see task-12-report.md and the package
   * README's "The marquee/resolveSceneTarget confound"): an earlier version
   * of this test ALSO measured `resolveSceneTarget` here and asserted a
   * scaling-gate FAIL for it, reading its near-exact growth with node count
   * (2010 → 6010 across mixed-1506 → mixed-4506) as a product defect — a
   * missing spatial-index query during marquee/box-select. That reading was
   * wrong and has been refuted:
   *
   * - `place(i)`'s grid has a FIXED width (5600 world units) and a HEIGHT
   *   that grows with node count. At this script's camera (x:30, y:30,
   *   scale:0.04) and pointer sweep ((5,5) → (250,720)), the swept WORLD
   *   rectangle is y ∈ [-625, 17250] — fixed, independent of scene size.
   * - mixed-1506 is ~3660 tall; mixed-4506 is ~10660 tall. BOTH fit entirely
   *   inside that sweep — so at both sizes this marquee selects essentially
   *   the WHOLE scene (twice: cold + warm).
   * - `resolveSceneTarget` is genuinely called once per SELECTED node
   *   (`resolveSelectedTargets` in `packages/renderer/src/selection/projectSceneSelection.ts`,
   *   invoked from `ChromeProducer` on every chrome rebuild) — legitimate
   *   O(selected) work. Selecting ~everything therefore costs ~everything;
   *   the near-exact growth is the EXPECTED signature of that, not evidence
   *   of missing culling.
   * - `MarqueeInteraction` DOES call `spatialIndex.search(marqueeBounds)`
   *   for candidate selection (`packages/renderer/src/interactions/gestures/MarqueeInteraction.ts`)
   *   — the hypothesized missing query was never missing.
   *
   * So this was a SCENARIO ARTEFACT (a fixed-footprint box whose selected
   * count happens to track total node count at the two sizes measured), not
   * a defect, and the failing assertion was removed rather than repointed —
   * see "What a valid test of the original hypothesis would need" in the
   * README for what replacing it correctly would require.
   */
  it(
    'marquee: effectiveSceneGraph is genuinely flat (the committed gate passes)',
    async () => {
      const script = readScript('marquee');
      const effectivePoints: ScalingPoint[] = [];
      for (const scene of ['mixed-1506', 'mixed-4506']) {
        const results = await runScenario({ scene, script });
        effectivePoints.push(point(scene, sumMetricAcrossPhases(results, 'effectiveSceneGraph')));
      }

      const committedGate = loadScalingGates(GATES_PATH).find(
        (g) => g.metric === 'effectiveSceneGraph' && g.script === 'marquee',
      );
      if (!committedGate) throw new Error('expected an effectiveSceneGraph/marquee gate in gates.json');
      const verdict = evaluateScalingSeries(committedGate, effectivePoints);
      console.log(
        `[scaling] effectiveSceneGraph/marquee: ${effectivePoints.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
      );
      expect(verdict.pass).toBe(true);
    },
    // Measured (three full-suite runs) at up to 20,819ms — consistently
    // 4-6x heavier than the `hover`/`pan` tests below even though all three
    // run the identical pair of scenes (`mixed-1506`, `mixed-4506`); the
    // `marquee` script itself does more work per run. That leaves under 1.5x
    // headroom under `vitest.config.ts`'s package-wide 30_000 `testTimeout`
    // (30000 / 20819 ≈ 1.44x), so this test keeps its own larger override —
    // `hover` and `pan` measured with ≥5x headroom under the same default
    // and had theirs removed.
    60_000,
  );

  it(
    'hover: resolveSceneTarget stays flat across scene sizes — the committed gate passes on real data',
    async () => {
      const script = readScript('hover');
      const points: ScalingPoint[] = [];
      for (const scene of ['mixed-1506', 'mixed-4506']) {
        const results = await runScenario({ scene, script });
        points.push(point(scene, sumMetricAcrossPhases(results, 'resolveSceneTarget')));
      }

      const gate = loadScalingGates(GATES_PATH).find(
        (g) => g.metric === 'resolveSceneTarget' && g.script === 'hover',
      );
      if (!gate) throw new Error('expected a resolveSceneTarget/hover gate in gates.json');
      const verdict = evaluateScalingSeries(gate, points);
      console.log(
        `[scaling] resolveSceneTarget/hover: ${points.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
      );
      expect(verdict.pass).toBe(true);
    },
  );

  /**
   * The one test that exercises the FULL public pipeline end to end —
   * `runScalingGate` itself, not just `evaluateScalingSeries` fed
   * pre-computed points: it loads `scripts/pan.json` from disk, runs
   * `runScenario` per declared scene, sums the metric, and evaluates the
   * verdict — proving the whole mechanism the other two tests only exercise
   * in halves.
   */
  it(
    'pan: framesSignalled stays flat across scene sizes via the full runScalingGate pipeline',
    async () => {
      const gates = loadScalingGates(GATES_PATH);
      const gate = gates.find((g) => g.metric === 'framesSignalled' && g.script === 'pan');
      if (!gate) throw new Error('expected a framesSignalled/pan gate in gates.json');

      const verdict = await runScalingGate(gate);
      console.log(
        `[scaling] framesSignalled/pan: ${verdict.points.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
      );
      expect(verdict.pass).toBe(true);
    },
  );
});
