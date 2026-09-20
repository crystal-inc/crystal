import {
  setInteractionCostRecording,
  isInteractionCostRecording,
  drainInteractionEventCosts,
} from '@repo/renderer/interactions/interactionCost';
import { bootEditor, type BootedEditor } from '../boot/bootEditor';
import { loadScene } from '../scene/loadScene';
import { runScript } from '../script/runScript';
import type { Script, Step } from '../script/types';
import { METRIC_LABELS } from './labels';
import { METRIC_UNITS, PERF_METRICS, type PerfMetric, type PerfResult } from './result';

/**
 * Exactly the metrics in the closed `PERF_METRICS` set that this harness
 * cannot safely read, each mapped to WHY — carried here so the reason ends
 * up on the emitted `UnavailablePerfResult.reason`, not only in this
 * comment. See `runScenario`'s doc comment for the fuller version of each.
 *
 * This map is the SINGLE SOURCE for "which metrics are unavailable" — the
 * result-building loop below asks it, and `collect.test.ts` asserts the
 * emitted set matches these exact four keys. Adding or removing an entry
 * here is what it means to change which metrics this harness can measure;
 * nothing else has to agree with it separately.
 *
 * Exported (not module-private) so `gates/scaling.ts` can refuse to declare a
 * scaling gate on one of these metrics by reading the SAME map, rather than
 * re-stating the four names as a second literal list that could drift from
 * this one.
 */
export const UNAVAILABLE_METRICS: ReadonlyMap<PerfMetric, string> = new Map([
  [
    'geometryPatches',
    'SceneGeometrySystem.takeFrameStats() is drained unconditionally on every ' +
      'rendered frame inside RenderCoreCanvasEngine.takeTsCounters(), whether or ' +
      'not anything is listening — by the time this module regains control after ' +
      'flushFrames(), the internal drain has already zeroed it. No public getter ' +
      'exposes the drained value afterward.',
  ],
  [
    'geometryPasses',
    'Same drain as geometryPatches — SceneGeometrySystem.takeFrameStats() empties ' +
      'both counters together, unconditionally, every rendered frame.',
  ],
  [
    'dirtyNodes',
    'DirtyTracker.flush() is private inside RenderCoreCanvasEngine with no getter. ' +
      'The only reachable underlying counter, SceneGraph.getRecentChangedNodeIds(), ' +
      'is the SAME drain-once accumulator the live DirtyTracker.poll() depends on ' +
      'draining itself, in a specific order — reading it from here would corrupt ' +
      'the engine\'s own dirty tracking, not just fail to measure it.',
  ],
  [
    'dirtyTouches',
    'Same hazard as dirtyNodes: SceneGraph.getRecentTouchedComponents() must be ' +
      'drained by the live DirtyTracker.poll() BEFORE getRecentChangedNodeIds(), or ' +
      'it returns empty — calling it externally would steal that drain from the ' +
      'engine rather than add a second, safe read of it.',
  ],
]);

/**
 * Fixed viewport this harness boots every scenario against. Not part of
 * `Script` — the scripts committed so far assume it (see e.g.
 * `runScript.test.ts`'s `1200 × 800`), and a scenario that needs a different
 * surface is a reason to widen `runScenario`'s options, not to guess one here.
 */
const VIEWPORT = { width: 1200, height: 800, dpr: 1 } as const;

/** How many frames `loadScene`'s own bulk insert is given to settle before
 *  counters reset — matches the idiom `loadScene.test.ts` already uses. */
const SETTLE_FRAMES_AFTER_LOAD = 3;

/** The `HostCounts` fields this module reads, snapshotted before/after a step. */
interface HostCountsSnapshot {
  applyCalls: number;
  bulkCalls: number;
  deltaBytes: number;
  deltaRecords: number;
  chromeBytes: number;
  renderCalls: number;
}

function snapshotHostCounts(booted: BootedEditor): HostCountsSnapshot {
  const c = booted.counts;
  return {
    applyCalls: c.applyCalls,
    bulkCalls: c.bulkCalls,
    deltaBytes: c.deltaBytes,
    deltaRecords: c.deltaRecords,
    chromeBytes: c.chromeBytes,
    renderCalls: c.renderCalls,
  };
}

/** A fresh all-zero per-phase accumulator, exhaustive over `PERF_METRICS`. */
function zeroPhaseTotals(): Record<PerfMetric, number> {
  const totals = {} as Record<PerfMetric, number>;
  for (const metric of PERF_METRICS) totals[metric] = 0;
  return totals;
}

/**
 * Wrap a `BootedEditor` so `flushFrames` also tallies how many animation-frame
 * callbacks it ran, without touching `bootEditor.ts` or anything render-core
 * owns. `runScript` calls only `booted.flushFrames(...)`, so handing it this
 * object is transparent to it — every other field is the SAME reference
 * (`counts`, `doc`, `canvas`, …), only `flushFrames` is intercepted.
 *
 * This is the harness-level stand-in for "how many times was the renderer
 * woken": every queued `requestAnimationFrame` callback that ran is one tick
 * of the render-on-demand loop, and `RenderCoreFrameDriver`'s own per-source
 * wake attribution (`WakeAttribution`) is not reachable from here — see this
 * module's top doc comment.
 */
function withFrameTally(booted: BootedEditor): {
  instrumented: BootedEditor;
  framesTicked: () => number;
} {
  let ticked = 0;
  const instrumented: BootedEditor = {
    ...booted,
    flushFrames: (n = 1) => {
      const ran = booted.flushFrames(n);
      ticked += ran;
      return ran;
    },
  };
  return { instrumented, framesTicked: () => ticked };
}

/**
 * Run one scenario script against a freshly booted, headless editor loaded
 * with `scene`, and return one `PerfResult` per (phase, metric) pair in the
 * closed `PERF_METRICS` set — every metric, every phase that executed at
 * least one step, even where the value is a measured `0`. Four metrics
 * (`UNAVAILABLE_METRICS`, below) are never measured at all and are emitted
 * as `UnavailablePerfResult` instead of a `0` — see "What is UNAVAILABLE
 * here" further down.
 *
 * ## Phase attribution
 *
 * Counters are snapshotted BEFORE and AFTER every individual step (not once
 * per script), and each step's delta is added into the accumulator for
 * `step.phase` — so two steps that reuse the same phase label later in the
 * script still land in one combined record, and a regression in one phase
 * never bleeds into another's numbers. Steps run ONE AT A TIME through
 * `runScript(booted, { ...script, steps: [step] })` rather than through one
 * call with the whole array — `runScript` has no other state across steps
 * (each `runStep` branch only reads `booted` and the one step it was given),
 * so this is behaviourally identical to running the script whole, with a
 * snapshot point this module controls between every step.
 *
 * An unsupported step (`StepOutcome.executed === false`) contributes nothing:
 * no counter moved, so there is nothing to attribute — and if that is the
 * ONLY step naming some phase, that phase is simply absent from the result,
 * rather than reported as zero work that never ran.
 *
 * ## Awaiting a step's async commit
 *
 * Steps run in sequence, each fully AWAITED before the next starts — a
 * `pointer`/`key` step that completes a gesture (drag, resize, rotate,
 * creation, a committing shortcut) has to let that gesture's async commit
 * settle before the snapshot below reads counters or the next step's
 * `pointerdown` re-enters a handler still mid-commit. `runScript` owns that
 * wait (`settleMicrotasks`, in its own doc comment) — this module only has
 * to await it, once per step, in order.
 *
 * ## The interaction-cost trap
 *
 * `effectiveSceneGraph` / `resolveSceneTarget` / `hitTestGrab` are recorded by
 * `packages/renderer/src/interactions/interactionCost.ts`, gated by
 * `setInteractionCostRecording`. The ENGINE only calls that setter itself
 * from `RenderCoreCanvasEngine.setFrameMetricsSink`, and only turns recording
 * on when `import.meta.env.DEV && sink !== null && core !== null`. Wiring a
 * sink here would look like the "supported" way in — but it is a dead end for
 * this harness specifically: `RenderCoreFrameDriver.emitMetrics` reads
 * `host.sampleFrameMetrics()` first and returns WITHOUT ever calling the sink
 * when that comes back `null`, and `sampleFrameMetrics` requires
 * `core.readFrameMetrics` — a member `recordingHost.ts` deliberately does not
 * implement (see its doc comment: no render-core pre-pass ever runs against
 * this host, so a synchronous frame-metrics snapshot never exists). A sink
 * registered here would therefore never fire, on any frame, ever — and
 * `setInteractionCostRecording` would silently stay `false`.
 *
 * So this module calls `setInteractionCostRecording(true)` DIRECTLY, and
 * drains `drainInteractionEventCosts()` itself after every step, rather than
 * going through `setFrameMetricsSink`. Both functions are internal to
 * `@repo/renderer` — not on its root barrel (`INTERACTION_OPS` is, the setter
 * and drain are not) and not in its `package.json` `exports` map before this
 * task. This module imports them from
 * `@repo/renderer/interactions/interactionCost`, a new one-line subpath
 * export added alongside this task pointing at the SAME module file — no new
 * counting site, only a read path onto counting that already exists. See the
 * package README's "Interaction-cost recording" section.
 *
 * `resolveSceneTarget` specifically is a LOWER BOUND, not a complete
 * measurement: `noteInteractionOp('resolveSceneTarget')` is called from
 * `packages/renderer/src/interactions/helpers/countedResolveSceneTarget.ts`,
 * a wrapper around the engine's scene-target resolution — any call site that
 * imports the underlying resolver directly instead of going through that
 * wrapper is invisible to this counter. See that file's own doc comment.
 *
 * Recording is restored to whatever it was BEFORE this call in a `finally` —
 * never unconditionally turned off — so a caller that nests `runScenario`
 * inside its own recording session is not silently disarmed.
 *
 * ## What is UNAVAILABLE here, and why — and why that is not `0`
 *
 * `geometryPatches`, `geometryPasses`, `dirtyNodes`, `dirtyTouches` are part
 * of the closed set (so a later consumer can always find a record for them)
 * but none of the four has a safe external read today. Reporting them as a
 * measured `0` would be indistinguishable from "this run genuinely did not
 * touch geometry or dirty tracking" — a comparator built on these records
 * would count them among its unchanged measurements FOREVER, implying
 * coverage that does not exist. So each is instead emitted as an
 * `UnavailablePerfResult`: `value: null`, `unavailable: true`, and a `reason`
 * string carrying the specific mechanism below — see `UNAVAILABLE_METRICS`
 * above, the single source both this comment and the emitted records draw
 * from.
 *
 * - `geometryPatches` / `geometryPasses` come from
 *   `SceneGeometrySystem.takeFrameStats()`, which
 *   `RenderCoreCanvasEngine.takeTsCounters()` DRAINS unconditionally on every
 *   rendered frame — sink or no sink (`RenderCoreCanvasEngine.ts` around line
 *   630). By the time control returns to this module after `flushFrames`,
 *   the internal drain has already run and zeroed it; there is no window in
 *   which an external caller could read it first. `SceneGeometrySystem` is
 *   registered on `engine.systems`, but the engine instance itself is not
 *   exposed by `bootEditor.ts`, and even if it were, reading the SAME drain
 *   a second time would just race the engine's own read, not add one.
 * - `dirtyNodes` / `dirtyTouches` come from `DirtyTracker.flush()`, entirely
 *   private inside `RenderCoreCanvasEngine` (no getter, and the flushed
 *   `DirtyFlags` is a local variable consumed and discarded inside one method
 *   call). The only technically-reachable underlying counters are
 *   `SceneGraph.getRecentChangedNodeIds()` /
 *   `getRecentTouchedComponents()` — and those must NOT be called from here:
 *   they are the exact drain-once accumulators the live `DirtyTracker.poll()`
 *   depends on draining itself, in a specific call order (per
 *   `SceneGraph`'s own doc comment). Calling them from this module would
 *   silently steal the engine's own dirty signal, not just fail to measure
 *   it — a correctness hazard, not merely a missing number.
 *
 * Closing either gap is a `@repo/renderer` change (a getter that exposes the
 * already-computed last-frame counters, mirroring `setFrameMetricsSink`'s
 * shape), not something this module can do from outside.
 */
export async function runScenario(opts: { scene: string; script: Script }): Promise<PerfResult[]> {
  const booted = await bootEditor({
    workspaceId: `perf-${opts.script.id}`,
    ...VIEWPORT,
  });

  const wasRecording = isInteractionCostRecording();
  setInteractionCostRecording(true);

  const phaseTotals = new Map<string, Record<PerfMetric, number>>();
  const phaseOrder: string[] = [];

  function totalsFor(phase: string): Record<PerfMetric, number> {
    let totals = phaseTotals.get(phase);
    if (!totals) {
      totals = zeroPhaseTotals();
      phaseTotals.set(phase, totals);
      phaseOrder.push(phase);
    }
    return totals;
  }

  async function runOneStep(step: Step): Promise<void> {
    const { instrumented, framesTicked } = withFrameTally(booted);
    const before = snapshotHostCounts(booted);
    const [outcome] = await runScript(instrumented, { ...opts.script, steps: [step] });
    const after = snapshotHostCounts(booted);
    const interactionEvents = drainInteractionEventCosts();

    if (!outcome?.executed) return;

    const totals = totalsFor(step.phase);
    totals.deltaBytes += after.deltaBytes - before.deltaBytes;
    totals.deltaRecords += after.deltaRecords - before.deltaRecords;
    totals.chromeBytes += after.chromeBytes - before.chromeBytes;
    totals.hostApplyCalls += after.applyCalls - before.applyCalls;
    totals.hostBulkCount += after.bulkCalls - before.bulkCalls;
    totals.hostRenderCalls += after.renderCalls - before.renderCalls;
    // In this harness `core.render()` is called exactly when a tick's
    // `RenderCoreFrameResult.rendered` is true (`pushAndRender` is the only
    // caller of either), so "frames drawn" and "render requests" read the
    // same delta here — two questions this closed set keeps distinct even
    // though this particular host answers them identically.
    totals.framesRendered += after.renderCalls - before.renderCalls;
    totals.framesSignalled += framesTicked();

    for (const event of interactionEvents) {
      totals.effectiveSceneGraph += event.ops.effectiveSceneGraph ?? 0;
      totals.resolveSceneTarget += event.ops.resolveSceneTarget ?? 0;
      totals.hitTestGrab += event.ops.hitTestGrab ?? 0;
    }
  }

  try {
    await loadScene(booted.doc, opts.scene);
    // Settle the load's own bulk delta before any phase starts counting, so
    // the cost of HYDRATING the scene never lands inside the script's first
    // phase — same idiom `loadScene.test.ts` uses after a load.
    booted.flushFrames(SETTLE_FRAMES_AFTER_LOAD);
    booted.resetCounters();
    drainInteractionEventCosts();

    for (const step of opts.script.steps) await runOneStep(step);
  } finally {
    setInteractionCostRecording(wasRecording);
    await booted.destroy();
  }

  const results: PerfResult[] = [];
  for (const phase of phaseOrder) {
    const totals = phaseTotals.get(phase)!;
    for (const metric of PERF_METRICS) {
      const common = {
        target: 'node-headless' as const,
        scene: opts.scene,
        script: opts.script.id,
        phase,
        metric,
        label: METRIC_LABELS[metric],
        unit: METRIC_UNITS[metric],
        lowerIsBetter: true as const,
      };
      const reason = UNAVAILABLE_METRICS.get(metric);
      results.push(
        reason !== undefined
          ? { ...common, value: null, unavailable: true, reason }
          // `totals[metric]` for an UNAVAILABLE metric is never incremented
          // (see `runOneStep` — none of the four is written to), so reading
          // it here would always be a dead `0`; the branch above is taken
          // for those four instead and this one never reads that field.
          : { ...common, value: totals[metric], unavailable: false },
      );
    }
  }
  return results;
}
