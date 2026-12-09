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
  return JSON.parse(
    readFileSync(resolve(SCRIPTS_DIR, `${id}.json`), 'utf8'),
  ) as Script;
}

function point(scene: string, value: number): ScalingPoint {
  return { scene, nodeCount: SCENE_MANIFEST[scene]!.nodeCount, value };
}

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
    // log2(1) === 0 — without the `|| 1` guard, this would demand the metric shrink to nothing.
    const band = allowedBand('O(log n)', 1, 1.3);
    expect(band.max).toBeCloseTo(1.3, 5);
    expect(band.min).toBeCloseTo(1 / 1.3, 5);
  });
});

// Synthetic points, no scenario execution — pins the exact pass/fail boundary the way
// `allowedBand` alone cannot (a real ratio must clear both band arithmetic and point ordering).
describe('evaluateScalingSeries — the mechanism can PASS and can FAIL', () => {
  const flatGate: ScalingGate = {
    metric: 'effectiveSceneGraph',
    script: 'marquee',
    scenes: ['mixed-1506', 'mixed-4506'],
    expected: 'O(1)',
    tolerance: 1.3,
  };

  it('passes when the measured value genuinely does not grow', () => {
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 12),
      point('mixed-4506', 12),
    ]);
    expect(verdict.pass).toBe(true);
    expect(verdict.checks).toHaveLength(1);
    expect(verdict.checks[0]!.valueRatio).toBeCloseTo(1, 5);
    expect(verdict.checks[0]!.pass).toBe(true);
  });

  it('FAILS when a value declared O(1) actually grows with scene size — proving the gate can catch a regression', () => {
    // Synthetic magnitude only, not a claim about product behaviour — a value that roughly
    // triples (sizeRatio ≈ 2.992) is nowhere near the O(1) band [1/1.3, 1.3] ≈ [0.77, 1.3].
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 2010),
      point('mixed-4506', 6010),
    ]);
    expect(verdict.pass).toBe(false);
    expect(verdict.checks[0]!.pass).toBe(false);
    expect(verdict.checks[0]!.valueRatio).toBeGreaterThan(flatGate.tolerance);
  });

  it('sits exactly on the upper edge of the band and passes (boundary is inclusive)', () => {
    const sizeRatio =
      SCENE_MANIFEST['mixed-4506']!.nodeCount /
      SCENE_MANIFEST['mixed-1506']!.nodeCount;
    const band = allowedBand('O(1)', sizeRatio, 1.3);
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 100),
      point('mixed-4506', 100 * band.max),
    ]);
    expect(verdict.checks[0]!.pass).toBe(true);
  });

  it('one unit past the upper edge of the band fails', () => {
    const sizeRatio =
      SCENE_MANIFEST['mixed-4506']!.nodeCount /
      SCENE_MANIFEST['mixed-1506']!.nodeCount;
    const band = allowedBand('O(1)', sizeRatio, 1.3);
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 100),
      point('mixed-4506', 100 * band.max + 0.01),
    ]);
    expect(verdict.checks[0]!.pass).toBe(false);
  });

  it('a linear metric declared O(n) passes when it genuinely tracks node count', () => {
    // Same synthetic numbers as above, reused for the same reason.
    const linearGate: ScalingGate = {
      ...flatGate,
      metric: 'resolveSceneTarget',
      expected: 'O(n)',
    };
    const verdict = evaluateScalingSeries(linearGate, [
      point('mixed-1506', 2010),
      point('mixed-4506', 6010),
    ]);
    expect(verdict.pass).toBe(true); // 6010/2010 ≈ 2.99 ≈ the sizeRatio itself
  });

  it('checks EVERY adjacent pair across three scenes — a regression on only the second hop still fails the gate', () => {
    const threeSceneGate: ScalingGate = {
      ...flatGate,
      scenes: ['mixed-1506', 'mixed-4506', 'mixed-15006'],
    };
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
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 0),
      point('mixed-4506', 0),
    ]);
    expect(verdict.checks[0]!.valueRatio).toBe(1);
    expect(verdict.pass).toBe(true);
  });

  it('a zero baseline growing to anything nonzero is infinite relative growth and fails any finite class', () => {
    const verdict = evaluateScalingSeries(flatGate, [
      point('mixed-1506', 0),
      point('mixed-4506', 1),
    ]);
    expect(verdict.checks[0]!.valueRatio).toBe(Number.POSITIVE_INFINITY);
    expect(verdict.pass).toBe(false);
  });
});

describe('a gate declaration fails loudly rather than silently skipping', () => {
  const base: ScalingGate = {
    metric: 'effectiveSceneGraph',
    script: 'marquee',
    scenes: ['mixed-1506', 'mixed-4506'],
    expected: 'O(1)',
    tolerance: 1.3,
  };

  it('throws for a metric outside the closed PerfMetric set', () => {
    expect(() =>
      evaluateScalingSeries({ ...base, metric: 'notAMetric' }, []),
    ).toThrow(/not a known PerfMetric/);
  });

  for (const unavailable of [
    'geometryPatches',
    'geometryPasses',
    'dirtyNodes',
    'dirtyTouches',
  ]) {
    it(`throws when declared on the structurally-unavailable metric "${unavailable}"`, () => {
      expect(() =>
        evaluateScalingSeries({ ...base, metric: unavailable }, []),
      ).toThrow(/structurally unavailable/);
    });
  }

  it('throws for an unknown complexity class', () => {
    expect(() =>
      evaluateScalingSeries({ ...base, expected: 'O(n!)' as never }, []),
    ).toThrow(/not a known ComplexityClass/);
  });

  it('throws for a tolerance that is not > 1', () => {
    expect(() => evaluateScalingSeries({ ...base, tolerance: 1 }, [])).toThrow(
      /tolerance must be/,
    );
    expect(() =>
      evaluateScalingSeries({ ...base, tolerance: 0.5 }, []),
    ).toThrow(/tolerance must be/);
  });

  it('throws for fewer than two scenes', () => {
    expect(() =>
      evaluateScalingSeries({ ...base, scenes: ['mixed-1506'] }, []),
    ).toThrow(/at least two scenes/);
  });

  it('throws for an unknown scene id', () => {
    expect(() =>
      evaluateScalingSeries(
        { ...base, scenes: ['mixed-1506', 'mixed-999-nonexistent'] },
        [],
      ),
    ).toThrow(/unknown scene/);
  });

  it('throws when the point series does not match the declared scenes', () => {
    expect(() => evaluateScalingSeries(base, [point('mixed-1506', 1)])).toThrow(
      /expected 2 points/,
    );
  });

  it('throws when a point is out of order relative to gate.scenes', () => {
    expect(() =>
      evaluateScalingSeries(base, [
        point('mixed-4506', 1),
        point('mixed-1506', 1),
      ]),
    ).toThrow(/point 0 is scene/);
  });

  it('runScalingGate throws for a script id with no committed file', async () => {
    await expect(
      runScalingGate({ ...base, script: 'does-not-exist-as-a-script' }),
    ).rejects.toThrow(/no script "does-not-exist-as-a-script\.json"/);
  });
});

describe('gates.json', () => {
  it('loads and validates every committed gate', () => {
    const gates = loadScalingGates(GATES_PATH);
    expect(gates.length).toBeGreaterThanOrEqual(2);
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
          {
            metric: 'effectiveSceneGraph',
            script: 'marquee',
            scenes: ['mixed-1506', 'mixed-4506'],
            expected: 'O(1)' /* tolerance missing */,
          },
        ]),
      );
      expect(() => loadScalingGates(path)).toThrow(
        /"tolerance" must be a number/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('real scenario execution', () => {
  /**
   * `marquee.json`'s own scene is `mixed-15006`, but its pointer/camera coordinates are
   * absolute and `buildMixed`/`buildBenchScene` share one grid+seed, so re-pointing `scene` at
   * a smaller `mixed-*` scene is mechanically valid. Only `effectiveSceneGraph` is asserted —
   * see the package README's "marquee/resolveSceneTarget confound" for why asserting
   * `resolveSceneTarget` is O(1) here would be invalid at these two scene sizes.
   */
  it('marquee: effectiveSceneGraph is genuinely flat (the committed gate passes)', async () => {
    const script = readScript('marquee');
    const effectivePoints: ScalingPoint[] = [];
    for (const scene of ['mixed-1506', 'mixed-4506']) {
      const results = await runScenario({ scene, script });
      effectivePoints.push(
        point(scene, sumMetricAcrossPhases(results, 'effectiveSceneGraph')),
      );
    }

    const committedGate = loadScalingGates(GATES_PATH).find(
      (g) => g.metric === 'effectiveSceneGraph' && g.script === 'marquee',
    );
    if (!committedGate)
      throw new Error(
        'expected an effectiveSceneGraph/marquee gate in gates.json',
      );
    const verdict = evaluateScalingSeries(committedGate, effectivePoints);
    console.log(
      `[scaling] effectiveSceneGraph/marquee: ${effectivePoints.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
    );
    expect(verdict.pass).toBe(true);
  }, 60_000); // pair of scenes; needs its own larger override on top of the package-wide default. // marquee does more work per run than hover/pan (below), despite running the identical

  it('resize: resolveSceneTarget stays flat across scene sizes — the committed gate passes on real data', async () => {
    const script = readScript('resize');
    const points: ScalingPoint[] = [];
    for (const scene of ['mixed-1506', 'mixed-4506']) {
      const results = await runScenario({ scene, script });
      points.push(
        point(scene, sumMetricAcrossPhases(results, 'resolveSceneTarget')),
      );
    }

    const gate = loadScalingGates(GATES_PATH).find(
      (g) => g.metric === 'resolveSceneTarget' && g.script === 'resize',
    );
    if (!gate)
      throw new Error(
        'expected a resolveSceneTarget/resize gate in gates.json',
      );
    const verdict = evaluateScalingSeries(gate, points);
    console.log(
      `[scaling] resolveSceneTarget/resize: ${points.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
    );
    expect(verdict.pass).toBe(true);
  });

  it('variant-edit publishes changes and signals frames independently of scene size', async () => {
    const script = readScript('variant-edit');
    const gates = loadScalingGates(GATES_PATH).filter(
      (gate) => gate.script === script.id,
    );
    const metrics = ['deltaRecords', 'framesSignalled'] as const;
    expect(gates.map((gate) => gate.metric).sort()).toEqual([...metrics]);
    const points = {
      deltaRecords: [] as ScalingPoint[],
      framesSignalled: [] as ScalingPoint[],
    };
    for (const scene of gates[0]!.scenes) {
      const results = await runScenario({ scene, script });
      for (const metric of metrics) {
        for (const phase of ['cold', 'warm'])
          expect(
            sumMetricAcrossPhases(
              results.filter((r) => r.phase === phase),
              metric,
            ),
          ).toBeGreaterThan(0);
        points[metric].push(
          point(scene, sumMetricAcrossPhases(results, metric)),
        );
      }
    }
    for (const metric of metrics) {
      const gate = gates.find((candidate) => candidate.metric === metric)!;
      expect(evaluateScalingSeries(gate, points[metric]).pass).toBe(true);
    }
  }, 60_000);

  it('flex-edit sends only the islands around an edit in a page of Fill sections', async () => {
    const gate = loadScalingGates(GATES_PATH).find(
      (candidate) =>
        candidate.script === 'flex-edit' && candidate.metric === 'deltaRecords',
    );
    if (!gate)
      throw new Error('expected a deltaRecords/flex-edit gate in gates.json');
    const script = readScript('flex-edit');
    const points: ScalingPoint[] = [];
    for (const scene of gate.scenes) {
      const results = await runScenario({ scene, script });
      for (const phase of ['cold', 'warm'])
        expect(
          sumMetricAcrossPhases(
            results.filter((r) => r.phase === phase),
            'deltaRecords',
          ),
        ).toBeGreaterThan(0);
      points.push(point(scene, sumMetricAcrossPhases(results, 'deltaRecords')));
    }
    console.log(
      `[scaling] deltaRecords/flex-edit: ${points.map((p) => `${p.scene}=${p.value}`).join(', ')}`,
    );
    expect(evaluateScalingSeries(gate, points).pass).toBe(true);
  }, 60_000);

  it('depart-remove costs each part only the nodes it removes', async () => {
    const gate = loadScalingGates(GATES_PATH).find(
      (candidate) =>
        candidate.script === 'depart-remove' &&
        candidate.metric === 'deltaRecords',
    );
    if (!gate)
      throw new Error(
        'expected a deltaRecords/depart-remove gate in gates.json',
      );
    const script = readScript('depart-remove');
    const points: ScalingPoint[] = [];
    for (const scene of gate.scenes) {
      const results = await runScenario({ scene, script });
      points.push(point(scene, sumMetricAcrossPhases(results, 'deltaRecords')));
    }
    console.log(
      `[scaling] deltaRecords/depart-remove: ${points.map((p) => `${p.scene}=${p.value}`).join(', ')}`,
    );
    expect(evaluateScalingSeries(gate, points).pass).toBe(true);
  }, 60_000);

  /** The one test exercising the FULL pipeline — `runScalingGate` itself, not
   *  `evaluateScalingSeries` fed pre-computed points like the other two. */
  it('pan: framesSignalled stays flat across scene sizes via the full runScalingGate pipeline', async () => {
    const gates = loadScalingGates(GATES_PATH);
    const gate = gates.find(
      (g) => g.metric === 'framesSignalled' && g.script === 'pan',
    );
    if (!gate)
      throw new Error('expected a framesSignalled/pan gate in gates.json');

    const verdict = await runScalingGate(gate);
    console.log(
      `[scaling] framesSignalled/pan: ${verdict.points.map((p) => `${p.scene}=${p.value}`).join(', ')}, ratio=${verdict.checks[0]!.valueRatio.toFixed(3)}, pass=${verdict.pass}`,
    );
    expect(verdict.pass).toBe(true);
  });
});
