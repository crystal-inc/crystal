import { describe, expect, it } from 'vitest';
import { isInteractionCostRecording } from '@repo/renderer/interactions/interactionCost';
import { runScenario } from '../src/index';
import { PERF_METRICS, type PerfMetric } from '../src/metrics/result';
import { METRIC_LABELS } from '../src/metrics/labels';
import { loadScriptFile } from '../src/script/scriptCatalog';

/**
 * The exact metrics `runScenario` cannot measure, asserted as the CONTRACT — independent of
 * `collect.ts`'s own `UNAVAILABLE_METRICS` map, so a drift between the two is a real failure
 * rather than a tautology.
 */
const EXPECTED_UNAVAILABLE_METRICS: readonly PerfMetric[] = [
  'geometryPatches',
  'geometryPasses',
  'dirtyNodes',
  'dirtyTouches',
];

describe('runScenario', () => {
  it('measures actual Alt-drag child discovery and its release without attributing it to idle', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: loadScriptFile('duplicate-drag-all'),
    });
    const work = (phase: string) => {
      const row = results.find(
        (result) =>
          result.phase === phase &&
          result.metric === 'ghostChildDiscoveryVisits',
      );
      if (!row || row.unavailable)
        throw new Error(`missing child discovery measurement for ${phase}`);
      expect(row.unit).toBe('count');
      return row.value;
    };
    expect(work('cold')).toBeGreaterThan(0);
    expect(work('warm')).toBeGreaterThan(0);
    expect(work('cold-release')).toBeGreaterThanOrEqual(0);
    expect(work('warm-release')).toBeGreaterThanOrEqual(0);
    expect(work('idle')).toBe(0);
  });

  it('emits labelled, lower-is-better records carrying the target key', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'marquee',
        scene: 'mixed-1506',
        steps: [
          {
            kind: 'pointer',
            phase: 'cold',
            from: [10, 10],
            to: [800, 600],
            steps: 50,
          },
          { kind: 'idle', phase: 'idle', frames: 10 },
        ],
      },
    });

    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.target).toBe('node-headless');
      expect(r.lowerIsBetter).toBe(true);
      expect(r.label).not.toBe(r.metric); // labels are plain language, not identifiers
    }
    expect(
      results.some((r) => r.phase === 'idle' && r.metric === 'framesRendered'),
    ).toBe(true);
  });

  it('emits every closed-set metric for every phase that ran, with its documented label and unit', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'dense',
        scene: 'mixed-1506',
        steps: [{ kind: 'idle', phase: 'idle', frames: 3 }],
      },
    });

    const idleMetrics = results
      .filter((r) => r.phase === 'idle')
      .map((r) => r.metric);
    expect(new Set(idleMetrics)).toEqual(new Set(PERF_METRICS));
    expect(idleMetrics).toHaveLength(PERF_METRICS.length);

    for (const r of results) {
      expect(r.label).toBe(
        METRIC_LABELS[r.metric as keyof typeof METRIC_LABELS],
      );
      expect(r.scene).toBe('mixed-1506');
      expect(r.script).toBe('dense');
      // Measured and unavailable are mutually exclusive per `PerfResult`'s discriminated
      // union; this loop exercises both without assuming which a given metric is.
      if (r.unavailable) {
        expect(r.value).toBeNull();
        expect(typeof r.reason).toBe('string');
        expect(r.reason.length).toBeGreaterThan(0);
      } else {
        expect(Number.isFinite(r.value)).toBe(true);
        expect(r.value).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('marks exactly the four undrainable metrics as unavailable — never a measured zero, always with a reason', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'unavailable-set',
        scene: 'mixed-1506',
        steps: [{ kind: 'idle', phase: 'idle', frames: 1 }],
      },
    });

    const idle = results.filter((r) => r.phase === 'idle');
    const unavailableMetrics = new Set(
      idle.filter((r) => r.unavailable).map((r) => r.metric),
    );

    // The precise SET, not merely its size — a fifth metric going dark must fail here.
    expect(unavailableMetrics).toEqual(new Set(EXPECTED_UNAVAILABLE_METRICS));

    for (const metric of EXPECTED_UNAVAILABLE_METRICS) {
      const r = idle.find((result) => result.metric === metric)!;
      if (!r.unavailable)
        throw new Error(
          `expected ${metric} to be unavailable, got a measured value`,
        );
      expect(r.value).toBeNull(); // never `0` — `0` would read as measured
      expect(typeof r.reason).toBe('string');
      expect(r.reason.length).toBeGreaterThan(0);
    }

    // Every OTHER metric in the closed set is measured, not unavailable.
    for (const metric of PERF_METRICS) {
      if (EXPECTED_UNAVAILABLE_METRICS.includes(metric)) continue;
      const r = idle.find((result) => result.metric === metric)!;
      if (r.unavailable)
        throw new Error(
          `expected ${metric} to be measured, got unavailable: ${r.reason}`,
        );
      expect(r.value).not.toBeNull();
      expect(typeof r.value).toBe('number');
    }
  });

  it('attributes counters to the phase they happened in, not to a running total', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'two-phase-drag',
        scene: 'mixed-1506',
        steps: [
          {
            kind: 'pointer',
            phase: 'drag-a',
            from: [0, 0],
            to: [400, 300],
            steps: 20,
          },
          {
            kind: 'pointer',
            phase: 'drag-b',
            from: [400, 300],
            to: [0, 0],
            steps: 20,
          },
        ],
      },
    });

    const byPhase = (phase: string, metric: string): number => {
      const r = results.find((r) => r.phase === phase && r.metric === metric)!;
      // Narrows `value` from `number | null` to `number` via the discriminant.
      if (r.unavailable)
        throw new Error(
          `expected ${metric} to be measured, got unavailable: ${r.reason}`,
        );
      return r.value;
    };

    // Both phases dispatch the same number of pointer events, so if phase attribution were
    // a running total instead of a per-phase delta, drag-b would be roughly DOUBLE drag-a.
    const signalledA = byPhase('drag-a', 'framesSignalled');
    const signalledB = byPhase('drag-b', 'framesSignalled');
    expect(signalledA).toBeGreaterThan(0);
    expect(signalledB).toBeGreaterThan(0);
    expect(signalledB).toBeLessThan(signalledA * 2);
  });

  it('restores interaction-cost recording to its prior state on success', async () => {
    const before = isInteractionCostRecording();

    await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'restore-success',
        scene: 'mixed-1506',
        steps: [{ kind: 'idle', phase: 'idle', frames: 1 }],
      },
    });

    expect(isInteractionCostRecording()).toBe(before);
  });

  /** A restore contract that looks right on the happy path is proven only by also exercising
   *  the FAILURE path — an unknown scene id makes `loadScene` throw deterministically after
   *  recording has already been turned on. */
  it('restores interaction-cost recording to its prior state even when the scenario throws', async () => {
    const before = isInteractionCostRecording();

    await expect(
      runScenario({
        scene: 'does-not-exist',
        script: { id: 'restore-failure', scene: 'does-not-exist', steps: [] },
      }),
    ).rejects.toThrow();

    expect(isInteractionCostRecording()).toBe(before);
  });
});
