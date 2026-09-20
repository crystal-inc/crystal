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
  return JSON.parse(readFileSync(resolve(SCRIPTS_DIR, `${id}.json`), 'utf8')) as Script;
}

/** Sum one metric's value across every phase, skipping unavailable records
 *  (which carry `value: null`, never a measured `0` — see `collect.ts`). */
function sum(results: PerfResult[], metric: string): number {
  let total = 0;
  for (const r of results) {
    if (r.metric === metric && !r.unavailable) total += r.value;
  }
  return total;
}

/**
 * The criterion this whole task turns on: a metric that never moves is worse
 * than no metric at all, because it grants false coverage — it sits in the
 * results table, gets counted among "unchanged", and tells nobody anything
 * true. Two determinism/wiring bugs on this plan would have passed every
 * test in this package EXCEPT one shaped like the checks below: an earlier
 * determinism test once passed against a scenario that wrote none of the
 * state it claimed to detect, and a `settleMicrotasks` bug made the warm
 * phase of four scripts silently no-op — a phase-presence check alone would
 * not have caught either.
 *
 * See `task-14-report.md` for the full systematic sweep this file is the
 * committed, fast subset of: nine real, plausible regressions were planted
 * directly in `@repo/renderer` production code (never in this package — this
 * harness only observes), one metric at a time, run, measured, and reverted
 * (confirmed via `git diff` after every single one). What is committed here
 * is cheap enough to run on every `pnpm --filter @repo/perf test`, so a
 * future regression in the WIRING (not the product's own behaviour) that
 * makes a metric go quiet fails CI immediately rather than waiting for the
 * next manual audit.
 */
describe('negative control', () => {
  /**
   * CONNECTIVITY, NOT A NEGATIVE CONTROL — stated plainly because the task
   * brief's own version of this test mistook the two, AND (discovered while
   * writing this file) does not even measure what it claims to: `runScenario`
   * deliberately SETTLES and RESETS counters after the scene's own bulk load,
   * before any phase starts counting (`collect.ts`'s `SETTLE_FRAMES_AFTER_LOAD`
   * + `resetCounters()` — exactly so scene-hydration cost never leaks into a
   * gesture's phase attribution). A run through `runScenario({ scene:
   * 'mixed-4506', script: resizeScript })` therefore reports the SAME
   * cold/warm `deltaBytes` as `mixed-1506` (both 103 bytes — a fixed-size
   * incremental edit to ONE node, independent of how many other nodes exist)
   * — confirmed by running exactly that comparison, which failed with
   * `206 === 206` before this test was corrected to measure the right thing.
   *
   * So this test reads `booted.counts.deltaBytes` directly, straight after
   * `loadScene` and BEFORE any settle/reset — the one place scene-size cost
   * is actually visible. It proves the pipeline from `SceneGraph` through
   * `DeltaSerializerV2` through `RenderCoreHost.applyDeltas` is wired up end
   * to end, not that `deltaBytes` would catch a specific regression — more
   * nodes encoding more bytes is almost true BY CONSTRUCTION. See the
   * report's "Mutation A" for the actual negative control on this metric:
   * forcing `RenderCoreGraphBinding.pushDelta` to always resend a full bulk
   * moved `resize.json`'s cold-phase `deltaBytes` from 103 to 3,679,104 — a
   * 35,720x jump from a one-line, entirely plausible regression (someone
   * breaks the incremental-diff cache) that `runScenario`'s phase-scoped
   * totals (unlike this test) DO detect.
   */
  it(
    'connectivity: a larger scene load encodes more bulk deltaBytes (the pipeline is wired end to end)',
    async () => {
      async function bulkLoadDeltaBytes(scene: string): Promise<number> {
        const booted = await bootEditor({ workspaceId: `nc-${scene}`, width: 1200, height: 800, dpr: 1 });
        try {
          await loadScene(booted.doc, scene);
          // The delta only crosses the RenderCoreHost seam once a frame
          // actually ticks — `loadScene` alone only writes the graph.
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
    },
    // Two full editor boots plus TWO real scene loads (mixed-1506 AND
    // mixed-4506, sequentially) make this the heaviest test in this file —
    // measured max 15,690ms across three full-suite runs, which leaves under
    // 2x headroom under `vitest.config.ts`'s package-wide 30_000
    // `testTimeout` (30000 / 15690 ≈ 1.9x). 60_000 restores real margin
    // (≈3.8x over the measured max) rather than running this specific test
    // at the same thin margin that already produced a flake elsewhere in
    // this package.
    60_000,
  );

  /**
   * The real "is this metric alive" check, scoped correctly. The task
   * brief's original version ran ONLY `marquee.json` and flagged any metric
   * constantly `0` across its phases as dead — but `marquee.json` never
   * mutates the committed scene graph (a marquee only changes selection via
   * presence), so `deltaBytes` / `deltaRecords` / `hostApplyCalls` are
   * LEGITIMATELY zero for that script at every phase. Run against marquee
   * alone, that check would misreport three healthy, correctly-zero metrics
   * as dead.
   *
   * `resize.json` is used instead: it grabs a handle (a real committed-scene
   * edit), so it is the one committed script cheap enough to run by default
   * that legitimately exercises ten of the eleven MEASURED metrics in the
   * same run (confirmed against a full per-phase dump while investigating
   * this task — see the report). The four metrics `UNAVAILABLE_METRICS`
   * marks `unavailable: true` are excluded on purpose — they carry `value:
   * null`, never a measured `0`, and are already covered by
   * `collect.test.ts`'s own "marks exactly the four undrainable metrics"
   * assertion; conflating "unavailable by design" with "measured and dead"
   * is exactly the confusion this task exists to prevent.
   *
   * `hostBulkCount` is ALSO excluded here, deliberately, and is proven alive
   * by a separate assertion below instead of by this loop — see that test's
   * doc comment for why it is structurally zero across every phase of every
   * one of the ten committed scripts, by design, and not a defect.
   */
  it(
    'no measured metric is structurally dead across resize.json (a script that touches every one of them)',
    async () => {
      const results = await runScenario({ scene: 'mixed-1506', script: resizeScript as never });
      const measuredMetrics = PERF_METRICS.filter((m) => !UNAVAILABLE_METRICS.has(m) && m !== 'hostBulkCount');

      const dead: string[] = [];
      for (const metric of measuredMetrics) {
        if (sum(results, metric) === 0) dead.push(metric);
      }
      expect(dead, `metrics that never moved off zero across resize.json: ${dead.join(', ')}`).toEqual([]);
    },
  );

  /**
   * `hostBulkCount` is a genuine finding, not a metric to quietly drop.
   * Across EVERY phase of EVERY one of the ten committed scripts it reads
   * `0` — proven for `resize.json` above (it was excluded from that loop
   * for exactly this reason) and true of the other nine by the same
   * mechanism: `runScenario` settles and resets counters right after the
   * scene's own bulk load (`collect.ts`'s `SETTLE_FRAMES_AFTER_LOAD` +
   * `resetCounters()`), and none of the ten scripts does anything —
   * page-switch, mirror recovery, a rejected incremental buffer — that would
   * trigger a SECOND bulk push during a phase. So `hostBulkCount` belongs to
   * a scenario not in v1 (a page-switch or recovery script), per this task's
   * decision rule, rather than to a defect in the counting site.
   *
   * The counting site itself is proven alive two ways: the FIRST bulk push
   * (the scene's own load, measured directly here, mirroring the
   * connectivity test above) sets it to exactly `1`; and, per the report's
   * "Mutation A", forcing `RenderCoreGraphBinding.pushDelta` to always
   * resend a full bulk moved `resize.json`'s TOTAL `hostBulkCount` from `0`
   * to `22` in a single run. Both are real movement — just neither is
   * reachable through `runScenario`'s phase-scoped API on any script
   * committed today.
   */
  it(
    'hostBulkCount: zero across every resize.json phase, but exactly 1 for the scene load itself — a scenario gap, not a dead counter',
    async () => {
      const results = await runScenario({ scene: 'mixed-1506', script: resizeScript as never });
      expect(sum(results, 'hostBulkCount'), 'hostBulkCount should be 0 across every phase').toBe(0);

      const booted = await bootEditor({ workspaceId: 'nc-bulk', width: 1200, height: 800, dpr: 1 });
      try {
        await loadScene(booted.doc, 'mixed-1506');
        booted.flushFrames(3);
        expect(booted.counts.bulkCalls, 'the scene load itself is exactly one bulk push').toBe(1);
      } finally {
        await booted.destroy();
      }
    },
  );

  /**
   * The `settleMicrotasks`-class check: silence must read as silence and
   * activity must read as activity, PER PHASE. The prior `settleMicrotasks`
   * bug made the `warm` phase of four scripts silently no-op — every phase
   * was PRESENT in the result (so a phase-presence check passed), but
   * `warm`'s counters read exactly like `idle`'s: zero. This test pins that
   * distinction directly rather than trusting phase presence alone: the
   * script's `idle` phase (30 frames of nothing) must report zero on every
   * interaction-cost metric, and its `cold` phase (a real drag) must not.
   */
  it(
    'resize.json: the idle phase is silent and the cold phase is not — the exact shape a silently no-op warm phase would have had',
    async () => {
      const results = await runScenario({ scene: 'mixed-1506', script: resizeScript as never });
      const inPhase = (phase: string, metric: string): number => {
        let total = 0;
        for (const r of results) {
          if (r.phase === phase && r.metric === metric && !r.unavailable) total += r.value;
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
        expect(inPhase('idle', metric), `idle.${metric} should be silent`).toBe(0);
        expect(inPhase('cold', metric), `cold.${metric} should not be silent`).toBeGreaterThan(0);
      }
    },
  );

  /**
   * Every metric `gates.json` actually GATES is measured nonzero on a real
   * run of its own declared script+scene pair — reusing the committed
   * declarations rather than a second hardcoded list, so a future gate
   * addition is covered automatically. This does not re-prove the scaling
   * BAND (that is `scaling.test.ts`'s job) — it proves the number the band
   * is computed from is not silently zero, which is the failure mode that
   * would make a scaling gate pass for the wrong reason: an `O(1)` gate on a
   * metric stuck at zero "passes" trivially and proves nothing (see
   * `evaluateScalingSeries`'s own "a zero-to-zero baseline is flat and
   * passes trivially" case in `scaling.test.ts`).
   */
  it(
    'every gate declared in gates.json measures a nonzero total on its own script+scene',
    async () => {
      const gates = loadScalingGates(GATES_PATH);
      for (const gate of gates) {
        const script = readScript(gate.script);
        const results = await runScenario({ scene: gate.scenes[0]!, script });
        const total = sum(results, gate.metric);
        expect(total, `${gate.metric}/${gate.script} at ${gate.scenes[0]} was zero`).toBeGreaterThan(0);
      }
    },
  );

  /**
   * `resolveSceneTarget` is a documented LOWER BOUND, not a complete
   * measurement (see `countedResolveSceneTarget.ts`'s own doc comment and the
   * package README). This is not a defect to fix here — it is a structural
   * property to keep visible. In this task's manual sweep (see the report),
   * `resolveSelectedTargets` (`packages/renderer/src/selection/
   * projectSceneSelection.ts`) was the one call site proven to move this
   * counter for `resize.json`. Planting a bypass there — importing
   * `@repo/engine/scene`'s `resolveSceneTarget` directly instead of the
   * counted wrapper, at that exact call site — moved `resize.json`'s
   * setup/cold/warm totals from 3/15/23 down to 2/14/22: a silent -1-per-
   * phase undercount with every OTHER metric (deltaBytes, chromeBytes,
   * hostRenderCalls, …) completely unchanged, because the real work still
   * happened — only the count of it went missing. No assertion here
   * reproduces that bypass: doing so would require editing `@repo/renderer`
   * production source from a committed test in this package, which the
   * README's "boundary rule" forbids even temporarily. Recorded instead as a
   * standing, accepted limitation.
   */
  it.todo(
    'resolveSceneTarget cannot detect a call site that bypasses countedResolveSceneTarget — accepted, documented limitation (see report)',
  );
});
