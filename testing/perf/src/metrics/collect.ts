import {
  setInteractionCostRecording,
  isInteractionCostRecording,
  drainInteractionEventCosts,
} from '@repo/renderer/interactions/interactionCost';
import { bootEditor, type BootedEditor } from '../boot/bootEditor';
import { addVariantFixture } from '../scene/addVariantFixture';
import { addFlexPageFixture } from '../scene/addFlexPageFixture';
import { addTokenBindingsFixture } from '../scene/addTokenBindingsFixture';
import { loadScene, verifiedScene } from '../scene/loadScene';
import { runScript } from '../script/runScript';
import type { Script, Step } from '../script/types';
import { METRIC_LABELS } from './labels';
import {
  METRIC_UNITS,
  PERF_METRICS,
  type PerfMetric,
  type PerfResult,
  type DragReleaseTiming,
} from './result';

/**
 * The metrics in `PERF_METRICS` this harness cannot safely read, mapped to WHY (the string
 * lands on `UnavailablePerfResult.reason`). Single source of truth: `collect.test.ts` asserts
 * the emitted set matches these exact keys, and `gates/scaling.ts` reads this same map to
 * refuse a gate on one of them.
 */
export const UNAVAILABLE_METRICS: ReadonlyMap<PerfMetric, string> = new Map([
  [
    'dirtyNodes',
    'DirtyTracker.flush() is private inside RenderCoreCanvasEngine with no getter. ' +
      'SceneGraph.getRecentNodeChanges() drains the same coherent change journal ' +
      'that the live DirtyTracker.poll() consumes. Reading it from here would ' +
      "steal the engine's dirty signal rather than safely measure it.",
  ],
  [
    'dirtyTouches',
    'Same hazard as dirtyNodes: touched-component keys belong to the coherent ' +
      'SceneGraph.getRecentNodeChanges() journal consumed by DirtyTracker.poll(). ' +
      "An external drain would steal the engine's signal rather than provide " +
      'an independent read.',
  ],
  [
    'programLiveVisible',
    'Counted by render-core and read through RenderCoreHost.readFrameMetrics. No ' +
      'render-core runs in this harness: the recording host implements no ' +
      'readFrameMetrics, and its render() always returns 0, so the live re-render ' +
      'loop a visible program drives never runs here either.',
  ],
  [
    'programEffectBakes',
    'Same source as programLiveVisible: a render-core frame counter reached only ' +
      'through readFrameMetrics, which the recording host does not implement.',
  ],
]);

/** Fixed viewport every scenario boots against; committed scripts assume `1200 × 800`. */
const VIEWPORT = { width: 1200, height: 800, dpr: 1 } as const;

/** Frames given to `loadScene`'s own bulk insert to settle before counters reset. */
const SETTLE_FRAMES_AFTER_LOAD = 3;
/** Bindings the `token-bindings` fixture adds. */
const TOKEN_BINDINGS = 2000;
/** Frames a staged load may take to land before a script runs, at most. */
const MAX_LANDING_FRAMES = 2000;

/** Run frames until the loop sleeps; a loop still awake at `maxFrames` is an error. */
export function drainToSleep(
  loop: Pick<BootedEditor, 'pending' | 'flushFrames'>,
  maxFrames: number,
): void {
  for (let i = 0; i < maxFrames && loop.pending() > 0; i += 1)
    loop.flushFrames(1);
  if (loop.pending() > 0)
    throw new Error(`scene load did not settle within ${maxFrames} frames`);
}

/** Every running total this module reads, snapshotted before/after a step. */
interface WorkSnapshot {
  applyCalls: number;
  bulkCalls: number;
  deltaBytes: number;
  deltaRecords: number;
  chromeBytes: number;
  renderCalls: number;
  modifierPushes: number;
  modifierIds: number;
  programRegistrations: number;
  geometryPatches: number;
  geometryPasses: number;
  instanceTreeWalks: number;
  bindingChecks: number;
}

/** Where every total stands before the editor has done anything. */
const NO_WORK: WorkSnapshot = {
  applyCalls: 0,
  bulkCalls: 0,
  deltaBytes: 0,
  deltaRecords: 0,
  chromeBytes: 0,
  renderCalls: 0,
  modifierPushes: 0,
  modifierIds: 0,
  programRegistrations: 0,
  geometryPatches: 0,
  geometryPasses: 0,
  instanceTreeWalks: 0,
  bindingChecks: 0,
};

function snapshotWork(booted: BootedEditor): WorkSnapshot {
  const c = booted.counts;
  return {
    applyCalls: c.applyCalls,
    bulkCalls: c.bulkCalls,
    deltaBytes: c.deltaBytes,
    deltaRecords: c.deltaRecords,
    chromeBytes: c.chromeBytes,
    renderCalls: c.renderCalls,
    modifierPushes: c.modifierPushes,
    modifierIds: c.modifierIds,
    programRegistrations: c.programRegistrations,
    ...booted.engineWork(),
    bindingChecks: booted.bindingChecks(),
  };
}

/** A fresh all-zero per-phase accumulator, exhaustive over `PERF_METRICS`. */
function zeroPhaseTotals(): Record<PerfMetric, number> {
  const totals = {} as Record<PerfMetric, number>;
  for (const metric of PERF_METRICS) totals[metric] = 0;
  return totals;
}

/**
 * Wraps a `BootedEditor` so `flushFrames` also tallies callbacks run, without touching
 * `bootEditor.ts`. Every other field is the same reference; only `flushFrames` is intercepted,
 * so it's transparent to `runScript`. Stands in for "how many times was the renderer woken":
 * `RenderCoreFrameDriver`'s own per-source `WakeAttribution` isn't reachable from here.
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
 * Runs one script against a booted, headless editor loaded with `scene`; returns one
 * `PerfResult` per (phase, metric). Counters are snapshotted before/after EACH step (not the
 * whole script) so two steps sharing a phase combine into one record; an unsupported step
 * contributes nothing, and a phase named only by such a step is absent from the result rather
 * than reported as zero. The `UNAVAILABLE_METRICS` are emitted as `UnavailablePerfResult`
 * (`value: null`) instead of a measured `0`, which a comparator would otherwise read as
 * "genuinely untouched" forever; see that map for why each is unreadable.
 *
 * Calls `setInteractionCostRecording(true)` directly rather than through
 * `setFrameMetricsSink`: that path requires `DEV && sink !== null && core !== null`, and
 * `RenderCoreFrameDriver.emitMetrics` never reaches the sink here since `recordingHost.ts`
 * implements no `readFrameMetrics`: recording would silently stay off. Restored to its prior
 * value in a `finally`, never unconditionally disabled. `resolveSceneTarget` is a LOWER BOUND:
 * a call site that bypasses `countedResolveSceneTarget.ts` is invisible to it.
 */
export async function runScenario(opts: {
  scene: string;
  script: Script;
  onReleaseTiming?: (sample: DragReleaseTiming) => void;
}): Promise<PerfResult[]> {
  const { openPhase } = opts.script;
  const workspaceId = `perf-${opts.script.id}`;
  const booted = await bootEditor({
    workspaceId,
    ...VIEWPORT,
    ...(openPhase !== undefined && {
      snapshot: {
        workspaceId,
        update: (await verifiedScene(opts.scene)).update,
        revision: opts.scene,
      },
    }),
  });

  const wasRecording = isInteractionCostRecording();
  setInteractionCostRecording(true);

  const phaseTotals = new Map<string, Record<PerfMetric, number>>();
  const phaseOrder: string[] = [];
  const { instrumented, framesTicked } = withFrameTally(booted);
  let release: {
    phase: string;
    gesturePhase: string;
    startedMs: number | null;
    selectedCount: number;
    before: WorkSnapshot;
    framesBefore: number;
    totals: Record<PerfMetric, number>;
  } | null = null;

  function totalsFor(phase: string): Record<PerfMetric, number> {
    let totals = phaseTotals.get(phase);
    if (!totals) {
      totals = zeroPhaseTotals();
      phaseTotals.set(phase, totals);
      phaseOrder.push(phase);
    }
    return totals;
  }

  function addWork(
    totals: Record<PerfMetric, number>,
    before: WorkSnapshot,
    after: WorkSnapshot,
    frames: number,
  ): void {
    totals.deltaBytes += after.deltaBytes - before.deltaBytes;
    totals.deltaRecords += after.deltaRecords - before.deltaRecords;
    totals.chromeBytes += after.chromeBytes - before.chromeBytes;
    totals.hostApplyCalls += after.applyCalls - before.applyCalls;
    totals.hostBulkCount += after.bulkCalls - before.bulkCalls;
    totals.hostRenderCalls += after.renderCalls - before.renderCalls;
    totals.hostModifierPushes += after.modifierPushes - before.modifierPushes;
    totals.hostModifierIds += after.modifierIds - before.modifierIds;
    totals.hostProgramRegistrations +=
      after.programRegistrations - before.programRegistrations;
    totals.geometryPatches += after.geometryPatches - before.geometryPatches;
    totals.geometryPasses += after.geometryPasses - before.geometryPasses;
    totals.instanceTreeWalks +=
      after.instanceTreeWalks - before.instanceTreeWalks;
    totals.tokenBindingChecks += after.bindingChecks - before.bindingChecks;
    totals.framesRendered += after.renderCalls - before.renderCalls;
    totals.framesSignalled += frames;
  }

  function addInteractionWork(
    totals: Record<PerfMetric, number>,
    events: ReturnType<typeof drainInteractionEventCosts>,
  ): void {
    for (const event of events) {
      totals.effectiveSceneGraph += event.ops.effectiveSceneGraph ?? 0;
      totals.resolveSceneTarget += event.ops.resolveSceneTarget ?? 0;
      totals.hitTestGrab += event.ops.hitTestGrab ?? 0;
    }
  }

  async function runOneStep(step: Step): Promise<void> {
    if (release && step.kind !== 'settle')
      throw new Error('drag release must be followed by a settle step');
    const before = snapshotWork(booted);
    const framesBefore = framesTicked();
    let beforeReleaseEvents: ReturnType<typeof drainInteractionEventCosts> = [];
    const [outcome] = await runScript(
      instrumented,
      { ...opts.script, steps: [step] },
      opts.scene,
      {
        onPointerRelease: (pointer) => {
          if (!pointer.releasePhase) return;
          beforeReleaseEvents = drainInteractionEventCosts();
          release = {
            phase: pointer.releasePhase,
            gesturePhase: pointer.phase,
            startedMs: opts.onReleaseTiming ? performance.now() : null,
            selectedCount: booted.selectionCount(),
            before: snapshotWork(booted),
            framesBefore: framesTicked(),
            totals: zeroPhaseTotals(),
          };
        },
      },
    );
    const after = snapshotWork(booted);
    const interactionEvents = drainInteractionEventCosts();
    if (release) {
      addInteractionWork(release.totals, interactionEvents);
      // Snapshot immediately before pointerup, finish after all deferred work.
      // This additional window leaves the existing gesture/settle counters intact.
      if (step.kind === 'settle') {
        if (booted.pending() !== 0)
          throw new Error('drag release did not settle');
        addWork(
          release.totals,
          release.before,
          after,
          framesTicked() - release.framesBefore,
        );
        const totals = totalsFor(release.phase);
        for (const metric of PERF_METRICS)
          totals[metric] += release.totals[metric];
        if (release.startedMs !== null) {
          opts.onReleaseTiming!({
            script: opts.script.id,
            scene: opts.scene,
            phase: release.gesturePhase,
            selectedCount: release.selectedCount,
            elapsedMs: performance.now() - release.startedMs,
          });
        }
        release = null;
      }
    }
    if (!outcome?.executed) return;

    const totals = totalsFor(step.phase);
    addWork(totals, before, after, framesTicked() - framesBefore);
    addInteractionWork(totals, beforeReleaseEvents);
    addInteractionWork(totals, interactionEvents);
  }

  try {
    if (openPhase === undefined) await loadScene(booted.doc, opts.scene);
    const graph = booted.doc.getPages()[0]!.sceneGraph;
    if (opts.script.fixture === 'variant') addVariantFixture(graph, 1, 4);
    // Rows grow with the scene, so a cost that follows the page shows as growth.
    if (opts.script.fixture === 'flex-page')
      addFlexPageFixture(graph, Math.round(graph.getAllNodes().size / 150));
    if (opts.script.fixture === 'token-bindings')
      addTokenBindingsFixture(booted.doc, TOKEN_BINDINGS);
    // Settle the load's bulk delta first so hydration cost doesn't land in phase 1.
    instrumented.flushFrames(SETTLE_FRAMES_AFTER_LOAD);
    // A load large enough to land in stages finishes landing first too.
    drainToSleep(instrumented, MAX_LANDING_FRAMES);
    if (openPhase !== undefined)
      addWork(
        totalsFor(openPhase),
        NO_WORK,
        snapshotWork(booted),
        framesTicked(),
      );
    booted.resetCounters();
    drainInteractionEventCosts();

    for (const step of opts.script.steps) await runOneStep(step);
    if (release) throw new Error('drag release has no terminal settle step');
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
          : { ...common, value: totals[metric], unavailable: false },
      );
    }
  }
  return results;
}
