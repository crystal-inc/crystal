import { percentile } from '@/features/editor/bench/metrics';
import { measureDesktopInput } from './desktopInputPresentation';
import { startPerfAgentRun } from './agentCanvasRun';
import {
  armStagedMutation,
  STAGED_WRITE_CAPACITY,
  type StagedMutationOptions,
} from './stagedMutation';
import { getClientHost } from '@/platform/clientHostRegistry';
import { nativeQueueReadout } from '@/features/editor/devtools/tabs/performance/nativeQueueReadout';
import type { NativeInvokeTimingSample } from '@/platform/ClientHost';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { subscribeFrameMetrics } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import type { ProfilerFrame } from '@/features/editor/devtools/tabs/performance/profilerReducers';
import type { NativePresentMetrics } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
import type { SceneGraph } from '@repo/engine/scene';
import { getNodeWorldBounds, type Bounds } from '@repo/engine/geometry';
import { createDevWorkTimingRecorder, type DevWorkTiming } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getWorkspaceOriginKind } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  isPerfSceneId,
  perfSceneBoards,
  loadPerfCrystalFile,
  loadPerfScene,
  type PerfFileLoad,
  type PerfSceneLoad,
  type PerfScenePart,
} from './perfScenes';

/**
 * E2E-build measurement probe for the canvas performance rig
 * (`testing/e2e/specs/perf`). It records, between `start` and `stop`:
 *
 *  - the gap between consecutive animation frames (what a dropped frame is);
 *  - every engine frame sample the profiler bus publishes (TS stage timings,
 *    render-core counters and per-pass time, native presentation);
 *  - for each routed input event, how long it waited before dispatch and how
 *    long its synchronous dispatch took.
 *
 * `stop` answers a summary rather than the raw samples: a 100k-node drag
 * produces thousands of samples and the driver reads the answer over WebDriver.
 */

interface Distribution {
  readonly count: number;
  readonly sum: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

interface WorstFrame {
  readonly gapMs: number;
  readonly atMs: number;
  /** Numeric leaves of the engine samples published inside this gap. */
  readonly engine: Readonly<Record<string, number>>;
  /** Input events dispatched inside this gap, by type. */
  readonly events: Readonly<Record<string, number>>;
  /**
   * The longest pause of the page's own timer overlapping this gap. Near the
   * gap itself, the page's main thread was blocked; near the timer period,
   * the page kept running while animation frames stopped arriving.
   */
  readonly timerMaxGapMs: number;
  readonly overlappingWork: readonly {
    stage: string;
    overlapMs: number;
    elapsedMs: number;
  }[];
}

interface CameraMotion {
  changedFrames: number;
  panDistancePx: number;
  maxPanStepPx: number;
  maxPanPxPerSecond: number;
  minScale: number;
  maxScale: number;
  panReversals: number;
  zoomReversals: number;
}

/** Every measured native render between these two reads, even when the WebView
 * skipped individual snapshots. A lapsed lease makes the percentile unknown. */
function nativeRenderWork(
  first?: NativePresentMetrics,
  last?: NativePresentMetrics,
) {
  const a = first?.renderTimeBands,
    b = last?.renderTimeBands;
  if (!first || !last || !a || !b || a.length !== b.length) return null;
  const counts = b.map((count, i) => count - a[i]!);
  const submissions = last.presentedFrames - first.presentedFrames;
  const measured = counts.reduce((sum, count) => sum + count, 0);
  if (counts.some((count) => count < 0) || measured > submissions) return null;
  const under16 = counts.slice(0, 16).reduce((sum, count) => sum + count, 0);
  let p95: { fromMs: number; belowMs: number | null } | null = null;
  if (measured > 0 && measured === submissions) {
    const rank = Math.ceil(measured * 0.95);
    let cumulative = 0;
    const band = counts.findIndex((count) => (cumulative += count) >= rank);
    const lower = (index: number) => (index < 16 ? index : (index - 15) * 16);
    p95 = {
      fromMs: lower(band),
      belowMs: band + 1 < counts.length ? lower(band + 1) : null,
    };
  }
  return { submissions, measured, under16, p95 };
}

type DisplayCounts = NonNullable<NativePresentMetrics['display']>;
type DesktopInputMonitor = Awaited<ReturnType<typeof measureDesktopInput>>;
export interface PerfRunSummary {
  readonly inputPresentation?: Awaited<
    ReturnType<NonNullable<DesktopInputMonitor>['finish']>
  > | null;
  readonly drag?: { moved: number; created: number; maxDistance: number };
  /** Delta between the first and last available native metric reads during the step. */
  readonly nativeRenderWork: ReturnType<typeof nativeRenderWork>;
  readonly metalDisplay: {
    samples: number;
    observed: number;
    displayed: number;
    displayedFull: number;
  } | null;
  readonly nativeQueue: ReturnType<ReturnType<typeof observeNativeQueue>>;
  readonly camera: CameraMotion;
  readonly wheelDeltas: { counts: Record<string, number>; other: number };
  readonly label: string;
  readonly durationMs: number;
  readonly frames: {
    readonly gaps: Distribution;
    readonly over20: number;
    readonly over34: number;
    readonly over50: number;
    readonly over100: number;
  };
  /** Pauses between ticks of a 5 ms page timer, independent of frames. */
  readonly timer: { readonly gaps: Distribution };
  readonly engine: {
    readonly samples: number;
    readonly rendered: number;
    /** Distinct native submissions observed, and submissions between reads without a sample. */
    readonly nativeFrames: { observed: number; missed: number };
    /** TS timings describe rendered JS ticks. Native timings describe distinct native cycles. */
    readonly fields: Readonly<Record<string, Distribution>>;
  };
  readonly input: Readonly<
    Record<
      string,
      { readonly queueMs: Distribution; readonly dispatchMs: Distribution }
    >
  >;
  /**
   * WebView scheduling proxy, from the event's timestamp through two rAF
   * ticks after dispatch. Metal presentation is observed independently. `press`, `firstMove` and `release` are the one
   * event each a gesture has; a slow first one is what a mean hides.
   */
  readonly latency: Readonly<Partial<Record<InputPhase, Distribution>>>;
  /**
   * The engine's own named work spans: per stage, how often and how long;
   * and the slowest top-level spans with what ran inside them.
   */
  readonly work: {
    readonly stages: Readonly<Record<string, Distribution>>;
    readonly slowest: readonly {
      readonly stage: string;
      readonly atMs: number;
      readonly durationMs: number;
      readonly inside: Readonly<Record<string, number>>;
    }[];
    readonly dropped: number;
  };
  readonly duringAgent?: {
    frameGaps: Distribution;
    timerGaps: Distribution;
    stages: Record<string, Distribution>;
  };
  readonly worst: readonly WorstFrame[];
}

type InputPhase =
  | 'press'
  | 'firstMove'
  | 'moves'
  | 'release'
  | 'firstHover'
  | 'hover'
  | 'wheel'
  | 'key';

function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) {
    return { count: 0, sum: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  let sum = 0;
  for (const value of sorted) sum += value;
  return {
    count: sorted.length,
    sum: round(sum),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted[sorted.length - 1]!),
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Flatten the numeric leaves of a sample into dotted keys. A list of
 * `{ name, ms }` stage timings becomes one key per stage; any other list is
 * skipped, because its entries are events rather than a per-frame quantity.
 */
function flattenNumbers(
  value: unknown,
  path: string,
  out: Record<string, number>,
  depth = 0,
): void {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) out[path] = (out[path] ?? 0) + value;
    return;
  }
  if (value === null || typeof value !== 'object' || depth > 5) return;
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (
        entry !== null &&
        typeof entry === 'object' &&
        typeof (entry as { name?: unknown }).name === 'string' &&
        typeof (entry as { ms?: unknown }).ms === 'number'
      ) {
        const stage = entry as { name: string; ms: number };
        const key = `${path}.${stage.name}`;
        out[key] = (out[key] ?? 0) + stage.ms;
      }
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    flattenNumbers(child, path ? `${path}.${key}` : key, out, depth + 1);
  }
}

const INPUT_EVENTS = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'wheel',
  'keydown',
  'keyup',
] as const;

interface ActiveRun {
  agentWindow?: { from: number; to: number };
  readonly finishQueue: ReturnType<typeof observeNativeQueue>;
  readonly nativeFrames: { observed: number; missed: number };
  readonly renderWork: () => PerfRunSummary['nativeRenderWork'];
  readonly display: () => PerfRunSummary['metalDisplay'];
  readonly camera: CameraMotion;
  readonly wheelDeltas: { counts: Record<string, number>; other: number };
  readonly label: string;
  readonly startedAt: number;
  readonly gaps: number[];
  readonly gapEnds: number[];
  /** Every animation-frame tick, the first included. */
  readonly ticks: number[];
  readonly samples: {
    atMs: number;
    rendered: boolean;
    flat: Record<string, number>;
  }[];
  readonly events: {
    type: string;
    atMs: number;
    queueMs: number;
    dispatchMs: number;
  }[];
  readonly work: () => { spans: readonly DevWorkTiming[]; dropped: number };
  /** Each timer pause as [start, end]. */
  readonly timerGaps: [number, number][];
  readonly stop: () => void;
}

/** The page timer's period: short enough to resolve a missed frame. */
const TIMER_PERIOD_MS = 5;

let active: ActiveRun | null = null;

/** Count offers at admission so a stalled native request cannot hide pressure. */
function observeNativeQueue() {
  const diagnostics = getClientHost().performanceDiagnostics;
  if (!diagnostics?.subscribeNativeQueueAdmission) return () => null;
  let frameOffers = 0;
  let mergedFrameOffers = 0;
  let cameraOffers = 0;
  let replacedCameras = 0;
  let peakOutstandingCommands = 0;
  const timings: (NativeInvokeTimingSample & { queuedAt: number })[] = [];
  const stopAdmissions = diagnostics.subscribeNativeQueueAdmission((sample) => {
    peakOutstandingCommands = Math.max(peakOutstandingCommands, sample.depth);
    if (sample.command !== 'frame_commit') return;
    frameOffers++;
    if (sample.replaced) mergedFrameOffers++;
    if (sample.hasCamera) cameraOffers++;
    if (sample.replacedCamera) replacedCameras++;
  });
  const stopTiming = diagnostics.subscribeNativeInvokeTiming((sample) => {
    if (sample.outputId === 'main-canvas')
      timings.push({ ...sample, queuedAt: performance.now() - sample.totalMs });
  });
  return (window?: { from: number; to: number }) => {
    stopAdmissions();
    stopTiming();
    const commands: Record<string, { wait: number[]; service: number[] }> = {};
    if (window)
      for (const sample of timings) {
        if (
          sample.queuedAt < window.from ||
          sample.queuedAt > window.to ||
          sample.phase !== 'fulfilled' ||
          sample.serviceMs === undefined
        )
          continue;
        const command = (commands[sample.command] ??= {
          wait: [],
          service: [],
        });
        command.wait.push(sample.survivorWaitMs);
        command.service.push(sample.serviceMs);
      }
    const duringAgent = Object.fromEntries(
      Object.entries(commands).map(([command, times]) => [
        command,
        {
          wait: distribution(times.wait),
          service: distribution(times.service),
        },
      ]),
    );
    return {
      frameOffers,
      mergedFrameOffers,
      cameraOffers,
      replacedCameras,
      peakOutstandingCommands,
      timing: nativeQueueReadout(timings),
      duringAgent,
    };
  };
}

function start(label: string, presentation: DesktopInputMonitor): void {
  if (active) throw new Error(`Perf run ${active.label} is still recording`);
  const gaps: number[] = [];
  const gapEnds: number[] = [];
  const samples: ActiveRun['samples'] = [];
  const events: ActiveRun['events'] = [];

  const ticks: number[] = [];
  let previous = useViewportStore.getState();
  let panDirection = 0;
  let zoomDirection = 0;
  const camera = {
    changedFrames: 0,
    panDistancePx: 0,
    maxPanStepPx: 0,
    maxPanPxPerSecond: 0,
    minScale: previous.scale,
    maxScale: previous.scale,
    panReversals: 0,
    zoomReversals: 0,
  };
  let last = 0;
  let raf = requestAnimationFrame(function tick(now) {
    ticks.push(now);
    const current = useViewportStore.getState();
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const ds = current.scale - previous.scale;
    if (dx || dy || ds) {
      camera.changedFrames++;
      if (ds) {
        camera.minScale = Math.min(camera.minScale, current.scale);
        camera.maxScale = Math.max(camera.maxScale, current.scale);
        const direction = Math.sign(ds);
        if (zoomDirection && zoomDirection !== direction)
          camera.zoomReversals++;
        zoomDirection = direction;
      } else {
        const step = Math.hypot(dx, dy);
        camera.panDistancePx += step;
        camera.maxPanStepPx = Math.max(camera.maxPanStepPx, step);
        if (last && now > last)
          camera.maxPanPxPerSecond = Math.max(
            camera.maxPanPxPerSecond,
            (1000 * step) / (now - last),
          );
        const direction = Math.sign(Math.abs(dx) >= Math.abs(dy) ? dx : dy);
        if (panDirection && panDirection !== direction) camera.panReversals++;
        panDirection = direction;
      }
    }
    previous = current;
    if (last !== 0) {
      gaps.push(now - last);
      gapEnds.push(now);
    }
    last = now;
    raf = requestAnimationFrame(tick);
  });

  let firstNative: NativePresentMetrics | undefined;
  let lastNative: NativePresentMetrics | undefined;
  let firstDisplay: DisplayCounts | undefined;
  let lastDisplay: DisplayCounts | undefined;
  let displaySamples = 0;
  const nativeFrames = { observed: 0, missed: 0 };
  const unsubscribe = subscribeFrameMetrics((frame: ProfilerFrame) => {
    if (frame.latency) presentation?.observe(frame.latency);
    if (frame.snapshot.nativePresent?.renderTimeBands) {
      firstNative ??= frame.snapshot.nativePresent;
      lastNative = frame.snapshot.nativePresent;
    }
    const display = frame.snapshot.nativePresent?.display;
    if (display) {
      firstDisplay ??= display;
      lastDisplay = display;
      displaySamples++;
    }
    const flat: Record<string, number> = {};
    const rendered = frame.rendered !== false;
    if (rendered) {
      flattenNumbers(frame.tsEngine, 'ts', flat);
      flattenNumbers(frame.tsCounters, 'tsCount', flat);
    }
    const observation = frame.nativeObservation;
    if (observation?.core) {
      nativeFrames.observed++;
      nativeFrames.missed += observation.missed;
    }
    if (observation) {
      if (observation.core) {
        for (const [key, value] of Object.entries(frame.snapshot))
          if (key !== 'nativeGpu')
            flattenNumbers(value, `core.${key}`, flat, 1);
      }
      if (observation.gpu)
        flattenNumbers(frame.snapshot.nativeGpu, 'core.nativeGpu', flat, 1);
    } else if (rendered) flattenNumbers(frame.snapshot, 'core', flat);
    samples.push({
      atMs: frame.timestampMs,
      rendered,
      flat,
    });
  });

  // Window capture opens an event and window bubble closes it, so the span is
  // the whole synchronous dispatch. A handler that stops propagation leaves
  // its event at 0 rather than at a guessed duration.
  const open = new WeakMap<Event, ActiveRun['events'][number]>();
  // WebKit can deliver several native scroll ticks as one DOM event. Keep
  // the units and modifiers alongside the actual deltas for replay.
  const wheelCounts = new Map<string, number>();
  let otherWheelDeltas = 0;
  const onCapture = (event: Event) => {
    const now = performance.now();
    const entry = {
      type: event.type,
      atMs: now,
      queueMs: Math.max(0, now - event.timeStamp),
      dispatchMs: 0,
    };
    if (event instanceof WheelEvent) {
      const key = [
        event.deltaMode,
        +event.metaKey,
        +event.ctrlKey,
        +event.shiftKey,
        event.deltaX,
        event.deltaY,
      ].join(',');
      if (wheelCounts.has(key) || wheelCounts.size < 64)
        wheelCounts.set(key, (wheelCounts.get(key) ?? 0) + 1);
      else otherWheelDeltas++;
    }
    open.set(event, entry);
    events.push(entry);
  };
  const onBubble = (event: Event) => {
    const entry = open.get(event);
    if (entry) entry.dispatchMs = performance.now() - entry.atMs;
  };
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, onCapture, { capture: true, passive: true });
    window.addEventListener(type, onBubble, { passive: true });
  }

  // Drained as the run goes: the recorder's buffer is bounded and a long
  // gesture emits more spans than it holds.
  const recorder = createDevWorkTimingRecorder();
  const workSpans: DevWorkTiming[] = [];
  let workDropped = 0;
  const drainWork = () => {
    const batch = recorder.drain();
    for (const span of batch.spans) workSpans.push(span);
    workDropped += batch.dropped;
  };
  const workTimer = setInterval(drainWork, 100);

  // A timer runs on the page's main thread but, unlike an animation frame,
  // does not wait for the display: it tells a blocked page from a page that
  // simply was not given frames.
  const timerGaps: [number, number][] = [];
  let lastTimer = performance.now();
  const pageTimer = setInterval(() => {
    const now = performance.now();
    timerGaps.push([lastTimer, now]);
    lastTimer = now;
  }, TIMER_PERIOD_MS);

  active = {
    finishQueue: observeNativeQueue(),
    nativeFrames,
    renderWork: () => nativeRenderWork(firstNative, lastNative),
    display: () =>
      firstDisplay && lastDisplay && displaySamples >= 2
        ? {
            samples: displaySamples,
            observed: lastDisplay.observed - firstDisplay.observed,
            displayed: lastDisplay.displayed - firstDisplay.displayed,
            displayedFull:
              lastDisplay.displayedFull - firstDisplay.displayedFull,
          }
        : null,
    camera,
    get wheelDeltas() {
      return {
        counts: Object.fromEntries(wheelCounts),
        other: otherWheelDeltas,
      };
    },
    label,
    startedAt: performance.now(),
    gaps,
    gapEnds,
    ticks,
    samples,
    events,
    work: () => {
      drainWork();
      return { spans: workSpans, dropped: workDropped };
    },
    timerGaps,
    stop: () => {
      clearInterval(workTimer);
      clearInterval(pageTimer);
      drainWork();
      recorder.dispose();
      cancelAnimationFrame(raf);
      unsubscribe();
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, onCapture, { capture: true });
        window.removeEventListener(type, onBubble);
      }
    },
  };
}

function stop(presentation: DesktopInputMonitor): PerfRunSummary {
  const run = active;
  if (!run) throw new Error('No perf run is recording');
  active = null;
  const nativeQueue = run.finishQueue(run.agentWindow);
  run.stop();

  let rendered = 0;
  const fieldValues: Record<string, number[]> = {};
  for (const sample of run.samples) {
    if (sample.rendered) rendered++;
    for (const [key, value] of Object.entries(sample.flat))
      (fieldValues[key] ??= []).push(value);
  }
  const fields: Record<string, Distribution> = {};
  for (const [key, values] of Object.entries(fieldValues)) {
    const summary = distribution(values);
    if (summary.max !== 0) fields[key] = summary;
  }

  const input: Record<
    string,
    { queueMs: Distribution; dispatchMs: Distribution }
  > = {};
  for (const type of INPUT_EVENTS) {
    const ofType = run.events.filter((event) => event.type === type);
    if (ofType.length === 0) continue;
    input[type] = {
      queueMs: distribution(ofType.map((event) => event.queueMs)),
      dispatchMs: distribution(ofType.map((event) => event.dispatchMs)),
    };
  }

  // Two WebView ticks after dispatch approximate a rendering opportunity.
  // Only the Metal callback observes physical display.
  const byPhase: Partial<Record<InputPhase, number[]>> = {};
  let pressed = false;
  let movedSincePress = false;
  let hovered = false;
  let tick = 0;
  for (const event of run.events) {
    let phase: InputPhase;
    if (event.type === 'pointerdown') {
      pressed = true;
      movedSincePress = false;
      phase = 'press';
    } else if (event.type === 'pointerup') {
      pressed = false;
      phase = 'release';
    } else if (event.type === 'pointermove') {
      if (pressed) {
        phase = movedSincePress ? 'moves' : 'firstMove';
        movedSincePress = true;
      } else {
        phase = hovered ? 'hover' : 'firstHover';
        hovered = true;
      }
    } else phase = event.type === 'wheel' ? 'wheel' : 'key';
    const dispatched = event.atMs + event.dispatchMs;
    while (tick < run.ticks.length && run.ticks[tick]! <= dispatched) tick++;
    const secondTick = run.ticks[tick + 1];
    if (secondTick === undefined) continue;
    (byPhase[phase] ??= []).push(secondTick - (event.atMs - event.queueMs));
  }
  const latency: Partial<Record<InputPhase, Distribution>> = {};
  for (const [phase, values] of Object.entries(byPhase))
    latency[phase as InputPhase] = distribution(values);

  const recorded = run.work();
  const firstWrite = recorded.spans.find(
    (span) => span.stage === 'workspace.canonical.before-observers',
  );
  if (firstWrite) presentation?.markMutationStart(firstWrite.startedMs);
  const byStage: Record<string, number[]> = {};
  const children = new Map<number, DevWorkTiming[]>();
  for (const span of recorded.spans) {
    (byStage[span.stage] ??= []).push(span.durationMs);
    if (span.parentId !== null) {
      const siblings = children.get(span.parentId);
      if (siblings) siblings.push(span);
      else children.set(span.parentId, [span]);
    }
  }
  const stages: Record<string, Distribution> = {};
  for (const [stage, values] of Object.entries(byStage))
    stages[stage] = distribution(values);
  const slowest = recorded.spans
    .filter((span) => span.parentId === null)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 4)
    .map((span) => {
      const inside: Record<string, number> = {};
      const pending = [...(children.get(span.id) ?? [])];
      while (pending.length > 0) {
        const child = pending.pop()!;
        inside[child.stage] = round(
          (inside[child.stage] ?? 0) + child.durationMs,
        );
        for (const nested of children.get(child.id) ?? []) pending.push(nested);
      }
      return {
        stage: span.stage,
        atMs: round(span.startedMs - run.startedAt),
        durationMs: round(span.durationMs),
        inside,
      };
    });

  const worst: WorstFrame[] = run.gaps
    .map((gapMs, index) => ({ gapMs, end: run.gapEnds[index]! }))
    .sort((a, b) => b.gapMs - a.gapMs)
    .slice(0, 5)
    .map(({ gapMs, end }) => {
      const from = end - gapMs;
      const engine: Record<string, number> = {};
      for (const sample of run.samples) {
        if (sample.atMs < from || sample.atMs > end) continue;
        for (const [key, value] of Object.entries(sample.flat)) {
          if (key.startsWith('ts.') || key.endsWith('Us')) {
            engine[key] = round((engine[key] ?? 0) + value);
          }
        }
      }
      const eventCounts: Record<string, number> = {};
      for (const event of run.events) {
        if (event.atMs < from || event.atMs > end) continue;
        eventCounts[event.type] = (eventCounts[event.type] ?? 0) + 1;
        const key = `${event.type}.dispatchMs`;
        eventCounts[key] = round((eventCounts[key] ?? 0) + event.dispatchMs);
      }
      for (const key of Object.keys(engine)) {
        if (engine[key] === 0) delete engine[key];
      }
      let timerMaxGapMs = 0;
      for (const [timerFrom, timerTo] of run.timerGaps) {
        if (timerTo < from || timerFrom > end) continue;
        timerMaxGapMs = Math.max(timerMaxGapMs, timerTo - timerFrom);
      }
      return {
        gapMs: round(gapMs),
        atMs: round(end - run.startedAt),
        engine,
        events: eventCounts,
        timerMaxGapMs: round(timerMaxGapMs),
        // Inclusive wall intervals. Nested work and asynchronous waits can overlap.
        overlappingWork: recorded.spans
          .flatMap((span) => {
            const overlap =
              Math.min(end, span.startedMs + span.durationMs) -
              Math.max(from, span.startedMs);
            return overlap > 0
              ? [
                  {
                    stage: span.stage,
                    overlapMs: round(overlap),
                    elapsedMs: round(span.durationMs),
                  },
                ]
              : [];
          })
          .sort((a, b) => b.overlapMs - a.overlapMs)
          .slice(0, 8),
      };
    });

  const window = run.agentWindow;
  const agentStages: Record<string, number[]> = {};
  if (window)
    for (const span of recorded.spans) {
      if (span.startedMs >= window.from && span.startedMs < window.to)
        (agentStages[span.stage] ??= []).push(span.durationMs);
    }
  return {
    ...(window
      ? {
          duringAgent: {
            frameGaps: distribution(
              run.gaps.filter(
                (gap, i) =>
                  run.gapEnds[i]! > window.from &&
                  run.gapEnds[i]! - gap < window.to,
              ),
            ),
            timerGaps: distribution(
              run.timerGaps
                .filter(([from, to]) => to > window.from && from < window.to)
                .map(([from, to]) => to - from),
            ),
            stages: Object.fromEntries(
              Object.entries(agentStages).map(([name, values]) => [
                name,
                distribution(values),
              ]),
            ),
          },
        }
      : {}),
    nativeQueue,
    nativeRenderWork: run.renderWork(),
    metalDisplay: run.display(),
    camera: run.camera,
    wheelDeltas: run.wheelDeltas,
    label: run.label,
    durationMs: round(performance.now() - run.startedAt),
    frames: {
      gaps: distribution(run.gaps),
      // A 60 Hz display delivers 16.7 ms frames with a millisecond or two of
      // jitter, so "missed a frame" starts a little above one interval.
      over20: run.gaps.filter((gap) => gap > 20).length,
      over34: run.gaps.filter((gap) => gap > 34).length,
      over50: run.gaps.filter((gap) => gap > 50).length,
      over100: run.gaps.filter((gap) => gap > 100).length,
    },
    timer: {
      gaps: distribution(run.timerGaps.map(([from, to]) => to - from)),
    },
    engine: {
      samples: run.samples.length,
      rendered,
      nativeFrames: run.nativeFrames,
      fields,
    },
    input,
    latency,
    work: { stages, slowest, dropped: recorded.dropped },
    worst,
  };
}

function firstRootPosition(
  graph: SceneGraph | undefined,
): { x: number; y: number } | null {
  const id = graph?.getRootIds()[0];
  const transform = id ? graph?.getNode(id)?.components.transform : undefined;
  return transform ? { x: transform.x, y: transform.y } : null;
}

export interface E2EPerfProbe {
  /** Replace the open document's first page with a perf scene. */
  loadScene(sceneId: string, part?: PerfScenePart): Promise<PerfSceneLoad>;
  /** Replace the open document's first page with a `.crystal` file's. */
  loadCrystalFile(base64: string): Promise<PerfFileLoad>;
  /** How many boards the scene has, so a run can build it in parts. */
  sceneBoards(sceneId: string): number | null;
  /**
   * Turn the canvas accessibility mirror on or off. The E2E baseline turns it
   * on (the harness observes the scene through it); a user has it off unless
   * they ask for it. It keeps one DOM element per node, so a run that is meant
   * to measure what a user gets turns it off before loading a large scene.
   */
  setAccessibilityMirror(enabled: boolean): void;
  /** Place the camera exactly; a precondition, never the measured gesture. */
  setViewport(viewport: { x: number; y: number; scale: number }): void;
  /** What the workload currently is, so a run can prove what it measured. */
  state(): {
    nodes: number;
    roots: number;
    selected: number;
    singleSelectedId: string | null;
    viewport: { x: number; y: number; scale: number };
    /** Where the first root sits, so a drag can be seen to have moved it. */
    firstRoot: { x: number; y: number } | null;
    /** `local` is the native library (Free); `hosted` is the server's. */
    origin: string;
    backend: string;
    /** Elements in the document: the mirror and the panels show up here. */
    domElements: number;
    /** Why the canvas renderer gave up, when it did; empty while it runs. */
    rendererFailures: readonly string[];
    accessibilityMirror: boolean;
  };
  resizeState(ids?: readonly string[]): {
    boxes: (Bounds & { id: string })[];
    selected: string[];
    undoDepth: number;
    undoLabel: string | null;
  };
  beginAgentLoading(targets: string[]): void;
  workingAgentFrames(): string[];
  endAgentLoading(): boolean;
  armStagedMutation(options: StagedMutationOptions): Promise<void>;
  endStagedInput: Awaited<ReturnType<typeof armStagedMutation>>['endInput'];
  finishStagedMutation(): Promise<void>;
  /** Launch the loopback stack's scripted agent on the first real gesture event. */
  armAgentEdit(input: 'wheel' | 'pointerdown'): Promise<void>;
  finishAgentEdit(): {
    applied: number;
    targets: number;
    inputBefore: number;
    inputAfter: number;
  };
  start(label: string): Promise<void>;
  stop(): Promise<PerfRunSummary>;
}

declare global {
  interface Window {
    __crystalPerf?: E2EPerfProbe;
  }
}

/** Publish the probe on the window the E2E driver executes in. */
export function installE2EPerfProbe(
  currentDoc: () => WorkspaceDoc | null,
  agent: AgentSessionService | null,
): () => void {
  let endLoading: (() => void) | undefined;
  let presentation: DesktopInputMonitor = null;
  let stagedSequence = 0;
  let mutation: ReturnType<typeof armStagedMutation> | undefined;
  let dragBefore: ReturnType<SceneGraph['getAllNodes']> | undefined;
  let edit: {
    dispose(): void;
    finish(): ReturnType<E2EPerfProbe['finishAgentEdit']>;
  } | null = null;
  const probe: E2EPerfProbe = {
    loadScene: (sceneId, part) => {
      const doc = currentDoc();
      if (!doc) throw new Error('No document is open');
      if (!isPerfSceneId(sceneId)) {
        throw new Error(`Unknown perf scene ${JSON.stringify(sceneId)}`);
      }
      // The rig may reopen the file next; the scene has to be on disk first.
      return loadPerfScene(doc, sceneId, part).then(async (load) => {
        await doc.flushPersistence();
        return load;
      });
    },
    loadCrystalFile: (base64) => {
      const doc = currentDoc();
      if (!doc) throw new Error('No document is open');
      const binary = atob(base64);
      const fileBytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++)
        fileBytes[index] = binary.charCodeAt(index);
      return loadPerfCrystalFile(doc, fileBytes).then(async (load) => {
        await doc.flushPersistence();
        return load;
      });
    },
    sceneBoards: perfSceneBoards,
    setAccessibilityMirror: (enabled) =>
      useCanvasAccessibilityStore.getState().setEnabled(enabled),
    setViewport: (viewport) =>
      useViewportStore.getState().setViewport(viewport),
    state: () => {
      const doc = currentDoc();
      const graph = doc?.getPages()[0]?.sceneGraph;
      const { selection } = useSelectionStore.getState();
      const { x, y, scale } = useViewportStore.getState();
      return {
        nodes: graph?.getAllNodes().size ?? 0,
        roots: graph?.getRootIds().length ?? 0,
        selected: selection.targets.size,
        singleSelectedId:
          selection.targets.size === 1
            ? (sceneSelectionNodeIds(selection).values().next().value ?? null)
            : null,
        viewport: { x, y, scale },
        firstRoot: firstRootPosition(graph),
        origin: (doc && getWorkspaceOriginKind(doc.id)) ?? 'unknown',
        backend: doc?.backend ?? 'unknown',
        domElements: document.getElementsByTagName('*').length,
        rendererFailures: [...rendererFailures],
        accessibilityMirror: useCanvasAccessibilityStore.getState().enabled,
      };
    },
    resizeState(ids) {
      const doc = currentDoc();
      const graph = doc?.getPages()[0]?.sceneGraph;
      const selected = [
        ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
      ].sort();
      return {
        boxes: graph
          ? (ids ?? selected).flatMap((id) =>
              graph.getNode(id)
                ? [{ id, ...getNodeWorldBounds(graph, id) }]
                : [],
            )
          : [],
        selected,
        undoDepth: doc?.undo.undoStackLength ?? 0,
        undoLabel: doc?.undo.peekUndoLabel() ?? null,
      };
    },
    beginAgentLoading(targets) {
      const session = mainCanvasSession.read()?.session;
      if (!agent || !session || session.document !== currentDoc() || endLoading)
        throw new Error('Expected an idle open document with an agent service');
      const page = session.binding.getPage();
      for (const id of targets) {
        if (!page.sceneGraph.getNode(id))
          throw new Error('Missing agent target ' + id);
      }
      const run = startPerfAgentRun(agent, session.document, page.id, targets);
      endLoading = () => {
        run.finish();
        endLoading = undefined;
      };
    },
    workingAgentFrames() {
      const port = mainCanvasSession
        .read()
        ?.session.getEngine()?.canvasAnimations;
      if (!port?.snapshot)
        throw new Error('Renderer animation snapshot unavailable');
      return port
        .snapshot()
        .filter(
          (item) =>
            item.placement.kind === 'world' && item.id.startsWith('working:'),
        )
        .map((item) => item.id.slice('working:'.length))
        .sort();
    },
    endAgentLoading() {
      if (!endLoading) return false;
      endLoading();
      return true;
    },
    async armStagedMutation(options) {
      const doc = currentDoc();
      if (!doc || mutation)
        throw new Error('Staged mutation requires an idle open document');
      if (!agent)
        throw new Error(
          'Staged agent mutation needs the canvas activity service',
        );
      // Reserve consecutive rows for all writes and their fixture removal.
      stagedSequence += STAGED_WRITE_CAPACITY + 1;
      mutation = armStagedMutation(doc, agent, options, stagedSequence);
      try {
        await mutation;
      } catch (error) {
        mutation = undefined;
        throw error;
      }
    },
    async endStagedInput() {
      const run = await mutation;
      if (!run) throw new Error('No active staged gesture');
      const result = await run.endInput();
      // Both arms share the write-clock window, so `duringAgent` compares like with like.
      const { turnStartedAt, turnFinishedAt } = result.timeline;
      if (active)
        active.agentWindow = { from: turnStartedAt, to: turnFinishedAt };
      presentation?.markAgentWindow(turnStartedAt, turnFinishedAt);
      return result;
    },
    async finishStagedMutation() {
      try {
        const prepared = await mutation;
        prepared?.dispose();
      } finally {
        mutation = undefined;
      }
    },
    async armAgentEdit(input) {
      const doc = currentDoc();
      const page = doc?.getPages()[0];
      if (!agent || !doc || !page || edit)
        throw new Error(
          'Expected an idle desktop fixture and active agent service',
        );
      const { models } = await agent.listModels(doc.id);
      const model = models.find(
        (item) =>
          item.id === 'crystal:e2e:scripted' &&
          item.availability === 'available',
      );
      if (!model) throw new Error('Loopback scripted agent unavailable');
      const launch = agent.captureLaunch(doc.id);
      const { sessionId } = await launch.createSession({
        documentId: doc.id,
        model,
      });
      let inputs = 0;
      let error: unknown;
      let applied = 0;
      let targets = 0;
      let inputBefore = 0;
      const countInput = () => {
        inputs++;
      };
      const motion = input === 'wheel' ? 'wheel' : 'pointermove';
      const release = subscribeWorkspaceCanonicalActivity(doc, (event) => {
        if (
          event.delivery !== 'live' ||
          event.phase !== 'applied' ||
          event.author?.kind !== 'agent'
        )
          return;
        if (!applied) inputBefore = inputs;
        applied++;
        targets += event.nodeIds.length;
      });
      const send = () => {
        void launch
          .sendMessage({
            documentId: doc.id,
            sessionId,
            model,
            text: 'Add a card',
            editorContext: { pageId: page.id, selectedIds: [] },
          })
          .catch((reason: unknown) => {
            error = reason;
          });
      };
      window.addEventListener(motion, countInput, {
        capture: true,
        passive: true,
      });
      window.addEventListener(input, send, {
        capture: true,
        passive: true,
        once: true,
      });
      edit = {
        dispose() {
          release();
          window.removeEventListener(input, send, true);
          window.removeEventListener(motion, countInput, true);
        },
        finish() {
          if (error) throw error;
          return {
            applied,
            targets,
            inputBefore,
            inputAfter: inputs - inputBefore,
          };
        },
      };
    },
    finishAgentEdit() {
      if (!edit) throw new Error('No scripted agent edit armed');
      const current = edit;
      edit = null;
      current.dispose();
      return current.finish();
    },
    async start(label) {
      dragBefore =
        label.startsWith('drag') || label.startsWith('alt-drag')
          ? currentDoc()?.getPages()[0]?.sceneGraph.getAllNodes()
          : undefined;
      presentation = await measureDesktopInput(
        getClientHost().performanceDiagnostics?.sampleDisplayClock,
      );
      start(label, presentation);
    },
    async stop() {
      const recorded = stop(presentation);
      const monitor = presentation;
      presentation = null;
      const summary: PerfRunSummary = {
        ...recorded,
        inputPresentation: (await monitor?.finish()) ?? null,
      };
      const before = dragBefore;
      dragBefore = undefined;
      if (!before) return summary;
      const graph = currentDoc()?.getPages()[0]?.sceneGraph;
      let moved = 0,
        created = 0,
        maxDistance = 0;
      for (const id of sceneSelectionNodeIds(
        useSelectionStore.getState().selection,
      )) {
        const node = graph?.getNode(id);
        if (!node) continue;
        const initial = before.get(id);
        if (!initial) {
          created++;
          continue;
        }
        const from = initial.components.transform,
          to = node.components.transform;
        const distance = Math.hypot(to.x - from.x, to.y - from.y);
        if (distance > 0) moved++;
        maxDistance = Math.max(maxDistance, distance);
      }
      return { ...summary, drag: { moved, created, maxDistance } };
    },
  };
  window.__crystalPerf = probe;
  // The failure screen of a production build names no cause; the canvas
  // engine logs it, so the rig reads it from there.
  const rendererFailures: string[] = [];
  const consoleError = console.error;
  console.error = (...args: unknown[]) => {
    if (
      typeof args[0] === 'string' &&
      args[0].startsWith('[useCanvasEngine]') &&
      rendererFailures.length < 8
    )
      rendererFailures.push(
        args
          .map((arg) => (arg instanceof Error ? arg.message : String(arg)))
          .join(' ')
          .slice(0, 500),
      );
    consoleError.apply(console, args);
  };
  return () => {
    edit?.dispose();
    void mutation?.then(
      (prepared) => prepared.dispose(),
      () => {},
    );
    endLoading?.();
    console.error = consoleError;
    if (active) {
      active.finishQueue();
      active.stop();
      active = null;
    }
    if (window.__crystalPerf === probe) delete window.__crystalPerf;
  };
}
