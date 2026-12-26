import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runScenario, UNAVAILABLE_METRICS } from '../src/metrics/collect';
import { PERF_METRICS, type PerfResult } from '../src/metrics/result';
import { loadScalingGates } from '../src/gates/scaling';
import { bootEditor } from '../src/boot/bootEditor';
import { loadScene } from '../src/scene/loadScene';
import type { Script } from '../src/script/types';
import resizeScript from '../scripts/resize.json';

const SCRIPTS_DIR = resolve(import.meta.dirname, '../scripts');
const GATES_PATH = resolve(import.meta.dirname, '../gates.json');

function readScript(id: string): Script {
  return JSON.parse(
    readFileSync(resolve(SCRIPTS_DIR, `${id}.json`), 'utf8'),
  ) as Script;
}

/** Sums one metric across every phase, skipping unavailable records (`value: null`). */
function sum(results: PerfResult[], metric: string): number {
  let total = 0;
  for (const r of results) {
    if (r.metric === metric && !r.unavailable) total += r.value;
  }
  return total;
}

/**
 * A metric that never moves is worse than none. It grants false coverage. This is the
 * committed, fast subset of a full mutation sweep: two real determinism/wiring bugs on this
 * plan would have passed every other test in this package except a check shaped like these.
 */
describe('negative control', () => {
  /**
   * CONNECTIVITY check, not a negative control: `runScenario` settles and resets counters
   * right after the scene's bulk load, before phase counting starts, so a run through it
   * reports the SAME deltaBytes for mixed-4506 as mixed-1506. This test reads
   * `booted.counts.deltaBytes` directly, straight after `loadScene`, before any settle/reset:
   * the one place scene-size cost is visible. It proves the pipeline is wired, not that this
   * metric would catch a regression (more nodes -> more bytes is almost true by construction).
   */
  it('connectivity: a larger scene load encodes more bulk deltaBytes (the pipeline is wired end to end)', async () => {
    async function bulkLoadDeltaBytes(scene: string): Promise<number> {
      const booted = await bootEditor({
        workspaceId: `nc-${scene}`,
        width: 1200,
        height: 800,
        dpr: 1,
      });
      try {
        await loadScene(booted.doc, scene);
        // The delta crosses the RenderCoreHost seam only once a frame ticks.
        booted.flushFrames(3);
        return booted.counts.deltaBytes;
      } finally {
        await booted.destroy();
      }
    }

    const small = await bulkLoadDeltaBytes('mixed-1506');
    const large = await bulkLoadDeltaBytes('mixed-4506');
    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThan(small);
  }, 60_000); // needs headroom above the package-wide 30_000ms testTimeout. // Two full boots plus two real scene loads make this the heaviest test here;

  /**
   * Runs against `resize.json`, not `marquee.json`: a marquee only changes selection via
   * presence, so deltaBytes/deltaRecords/hostApplyCalls are LEGITIMATELY zero there: checking
   * against it would misreport three healthy metrics as dead. `UNAVAILABLE_METRICS` are
   * excluded (they carry `value: null`, never a measured `0`); `hostBulkCount` is excluded too
   * and proven alive by a separate test below instead, as are `hostProgramRegistrations`
   * (`livePrograms.test.ts`), `geometryPatches`, `instanceTreeWalks` and
   * `tokenBindingChecks` (`largeFileWork.test.ts`).
   */
  it('no measured metric is structurally dead across resize.json (a script that touches every one of them)', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: resizeScript as never,
    });
    // Excluded like `hostBulkCount`: resize.json's scene has no programs, no component
    // instances, no token bindings and no layout whose elements move with the resized one.
    const measuredMetrics = PERF_METRICS.filter(
      (m) =>
        !UNAVAILABLE_METRICS.has(m) &&
        m !== 'hostBulkCount' &&
        m !== 'hostProgramRegistrations' &&
        m !== 'geometryPatches' &&
        m !== 'instanceTreeWalks' &&
        m !== 'tokenBindingChecks',
    );

    const dead: string[] = [];
    for (const metric of measuredMetrics) {
      if (sum(results, metric) === 0) dead.push(metric);
    }
    expect(
      dead,
      `metrics that never moved off zero across resize.json: ${dead.join(', ')}`,
    ).toEqual([]);
  });

  /**
   * `hostBulkCount` reads 0 across every phase of every committed script: `runScenario`
   * settles and resets counters right after the scene's own bulk load, and no committed
   * script triggers a second bulk push mid-run. A scenario gap (no page-switch/recovery script
   * exists yet), not a dead counter: the scene's own load sets it to exactly 1, proven below.
   */
  it('hostBulkCount: zero across every resize.json phase, but exactly 1 for the scene load itself; a scenario gap, not a dead counter', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: resizeScript as never,
    });
    expect(
      sum(results, 'hostBulkCount'),
      'hostBulkCount should be 0 across every phase',
    ).toBe(0);

    const booted = await bootEditor({
      workspaceId: 'nc-bulk',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    try {
      await loadScene(booted.doc, 'mixed-1506');
      booted.flushFrames(3);
      expect(
        booted.counts.bulkCalls,
        'the scene load itself is exactly one bulk push',
      ).toBe(1);
    } finally {
      await booted.destroy();
    }
  });

  /**
   * Pins silence vs. activity PER PHASE rather than trusting phase presence: a prior
   * `settleMicrotasks` bug made the `warm` phase of four scripts silently no-op while still
   * appearing present in the result, reading exactly like `idle`.
   */
  it('resize.json: the idle phase is silent and the cold phase is not; the exact shape a silently no-op warm phase would have had', async () => {
    const results = await runScenario({
      scene: 'mixed-1506',
      script: resizeScript as never,
    });
    const inPhase = (phase: string, metric: string): number => {
      let total = 0;
      for (const r of results) {
        if (r.phase === phase && r.metric === metric && !r.unavailable)
          total += r.value;
      }
      return total;
    };

    for (const metric of [
      'effectiveSceneGraph',
      'resolveSceneTarget',
      'hitTestGrab',
      'framesSignalled',
      'deltaBytes',
    ] as const) {
      expect(inPhase('idle', metric), `idle.${metric} should be silent`).toBe(
        0,
      );
      expect(
        inPhase('cold', metric),
        `cold.${metric} should not be silent`,
      ).toBeGreaterThan(0);
    }
  });

  /**
   * Reuses `gates.json`'s own declarations so a future gate is covered automatically. Proves
   * the number a scaling band is computed from isn't silently zero: an `O(1)` gate on a
   * metric stuck at 0 would pass trivially and prove nothing.
   */
  it('every gate declared in gates.json measures a nonzero total on its own script+scene', async () => {
    const gates = loadScalingGates(GATES_PATH);
    for (const gate of gates) {
      const script = readScript(gate.script);
      const results = await runScenario({ scene: gate.scenes[0]!, script });
      const total = sum(results, gate.metric);
      expect(
        total,
        `${gate.metric}/${gate.script} at ${gate.scenes[0]} was zero`,
      ).toBeGreaterThan(0);
    }
  });

  /**
   * `resolveSceneTarget` is a documented LOWER BOUND (see `countedResolveSceneTarget.ts`). Not
   * tested here: reproducing the bypass would mean editing `@repo/renderer` production source
   * from this package, which the README's boundary rule forbids even temporarily.
   */
  it.todo(
    'resolveSceneTarget cannot detect a call site that bypasses countedResolveSceneTarget: accepted, documented limitation (see report)',
  );
});
