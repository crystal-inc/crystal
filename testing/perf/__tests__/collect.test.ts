import { describe, expect, it } from 'vitest';
import { isInteractionCostRecording } from '@repo/renderer/interactions/interactionCost';
import { runScenario } from '../src/index';
import { PERF_METRICS, type PerfMetric } from '../src/metrics/result';
import { METRIC_LABELS } from '../src/metrics/labels';

/**
 * The exact metrics `runScenario` cannot measure, asserted here as the
 * CONTRACT — independent of `collect.ts`'s own `UNAVAILABLE_METRICS` map, so
 * a drift between what that module emits and what a consumer is entitled to
 * expect shows up as a real failure rather than a tautology. If a fifth
 * metric becomes unreadable, or one of these four becomes readable, this
 * list has to change on purpose and the test goes red until it does.
 */
const EXPECTED_UNAVAILABLE_METRICS: readonly PerfMetric[] = [
  'geometryPatches',
  'geometryPasses',
  'dirtyNodes',
  'dirtyTouches',
];

describe('runScenario', () => {
  it('emits labelled, lower-is-better records carrying the target key', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: {
        id: 'marquee',
        scene: 'mixed-1506',
        steps: [
          { kind: 'pointer', phase: 'cold', from: [10, 10], to: [800, 600], steps: 50 },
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
    expect(results.some((r) => r.phase === 'idle' && r.metric === 'framesRendered')).toBe(true);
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

    const idleMetrics = results.filter((r) => r.phase === 'idle').map((r) => r.metric);
    expect(new Set(idleMetrics)).toEqual(new Set(PERF_METRICS));
    expect(idleMetrics).toHaveLength(PERF_METRICS.length);

    for (const r of results) {
      expect(r.label).toBe(METRIC_LABELS[r.metric as keyof typeof METRIC_LABELS]);
      expect(r.scene).toBe('mixed-1506');
      expect(r.script).toBe('dense');
      // A record is EITHER measured (a finite, non-negative number, never
      // `null`) OR unavailable (`null`, never a number) — the two shapes
      // are mutually exclusive per `PerfResult`'s discriminated union, and
      // this loop exercises both without assuming which one a given metric
      // is (the next test pins exactly which metrics land in which branch).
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
    const unavailableMetrics = new Set(idle.filter((r) => r.unavailable).map((r) => r.metric));

    // The precise SET, not merely its size — a fifth metric going dark, or
    // one of these four becoming readable, changes this set and must fail
    // here rather than pass silently.
    expect(unavailableMetrics).toEqual(new Set(EXPECTED_UNAVAILABLE_METRICS));

    for (const metric of EXPECTED_UNAVAILABLE_METRICS) {
      const r = idle.find((result) => result.metric === metric)!;
      if (!r.unavailable) throw new Error(`expected ${metric} to be unavailable, got a measured value`);
      expect(r.value).toBeNull(); // never `0` — `0` would read as measured
      expect(typeof r.reason).toBe('string');
      expect(r.reason.length).toBeGreaterThan(0);
    }

    // Every OTHER metric in the closed set is measured, not unavailable.
    for (const metric of PERF_METRICS) {
      if (EXPECTED_UNAVAILABLE_METRICS.includes(metric)) continue;
      const r = idle.find((result) => result.metric === metric)!;
      if (r.unavailable) throw new Error(`expected ${metric} to be measured, got unavailable: ${r.reason}`);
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
          { kind: 'pointer', phase: 'drag-a', from: [0, 0], to: [400, 300], steps: 20 },
          { kind: 'pointer', phase: 'drag-b', from: [400, 300], to: [0, 0], steps: 20 },
        ],
      },
    });

    const byPhase = (phase: string, metric: string): number => {
      const r = results.find((r) => r.phase === phase && r.metric === metric)!;
      // `framesSignalled` is always measured (not one of the four
      // unavailable metrics), so this narrows `value` from `number | null`
      // to `number` via the discriminant rather than asserting it away.
      if (r.unavailable) throw new Error(`expected ${metric} to be measured, got unavailable: ${r.reason}`);
      return r.value;
    };

    // Both phases dispatch the same NUMBER of pointer events (21 each:
    // pointerdown + 20 pointermoves... plus pointerup — see `runScript`'s
    // `runPointer`), so both phases wake the loop a comparable number of
    // times. If phase attribution were a running total instead of a
    // per-phase delta, `drag-b`'s figure would be roughly DOUBLE `drag-a`'s
    // (it would include `drag-a`'s work too) rather than comparable to it.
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

  /**
   * The standing lesson this task was briefed with: a restore contract that
   * reads correctly in the happy path and is wrong is caught only by a
   * round-trip test that also exercises the FAILURE path. `setInteractionCostRecording`
   * is global process state — a version of this restore written as
   * `try { ... } finally { setInteractionCostRecording(wasRecording); await booted.destroy(); }`
   * only proves itself if something in the `try` actually throws. An unknown
   * scene id makes `loadScene` throw deterministically, inside the `try`,
   * after recording has already been turned on.
   */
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
