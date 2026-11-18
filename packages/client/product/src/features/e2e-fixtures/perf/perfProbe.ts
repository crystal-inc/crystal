import { subscribeFrameMetrics } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import type { ProfilerFrame } from '@/features/editor/devtools/tabs/performance/profilerReducers';
import type { SceneGraph } from '@repo/engine/scene';
import {
  createDevWorkTimingRecorder,
  type DevWorkTiming,
} from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getWorkspaceOriginKind } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  isModernBenchScene,
  MODERN_BENCH_SCENES,
} from '@/features/editor/bench/modern/catalog';
import {
  isPerfSceneId,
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
}

export interface PerfRunSummary {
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
    /** Distribution of every numeric leaf across RENDERED samples. */
    readonly fields: Readonly<Record<string, Distribution>>;
  };
  readonly input: Readonly<
    Record<
      string,
      { readonly queueMs: Distribution; readonly dispatchMs: Distribution }
    >
  >;
  /**
   * Input to picture, by where the event falls in its gesture: from the
   * event's own timestamp to the display refresh that follows the frame
   * drawn after its dispatch. `press`, `firstMove` and `release` are the one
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
  const at = (p: number) =>
    sorted[
      Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
    ]!;
  let sum = 0;
  for (const value of sorted) sum += value;
  return {
    count: sorted.length,
    sum: round(sum),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    p99: round(at(0.99)),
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

function start(label: string): void {
  if (active) throw new Error(`Perf run ${active.label} is still recording`);
  const gaps: number[] = [];
  const gapEnds: number[] = [];
  const samples: ActiveRun['samples'] = [];
  const events: ActiveRun['events'] = [];

  const ticks: number[] = [];
  let last = 0;
  let raf = requestAnimationFrame(function tick(now) {
    ticks.push(now);
    if (last !== 0) {
      gaps.push(now - last);
      gapEnds.push(now);
    }
    last = now;
    raf = requestAnimationFrame(tick);
  });

  const unsubscribe = subscribeFrameMetrics((frame: ProfilerFrame) => {
    const flat: Record<string, number> = {};
    flattenNumbers(frame.tsEngine, 'ts', flat);
    flattenNumbers(frame.tsCounters, 'tsCount', flat);
    flattenNumbers(frame.snapshot, 'core', flat);
    samples.push({
      atMs: frame.timestampMs,
      rendered: frame.rendered !== false,
      flat,
    });
  });

  // Window capture opens an event and window bubble closes it, so the span is
  // the whole synchronous dispatch. A handler that stops propagation leaves
  // its event at 0 rather than at a guessed duration.
  const open = new WeakMap<Event, ActiveRun['events'][number]>();
  const onCapture = (event: Event) => {
    const now = performance.now();
    const entry = {
      type: event.type,
      atMs: now,
      queueMs: Math.max(0, now - event.timeStamp),
      dispatchMs: 0,
    };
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

function stop(): PerfRunSummary {
  const run = active;
  if (!run) throw new Error('No perf run is recording');
  active = null;
  run.stop();

  const rendered = run.samples.filter((sample) => sample.rendered);
  const fieldValues: Record<string, number[]> = {};
  for (const sample of rendered) {
    for (const [key, value] of Object.entries(sample.flat)) {
      (fieldValues[key] ??= []).push(value);
    }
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

  // The frame that answers an event starts at the first tick after its
  // dispatch; the tick after that is the refresh it is shown at (later when
  // the frame overran). An event the run ended before showing is left out.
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
    const shown = run.ticks[tick + 1];
    if (shown === undefined) continue;
    (byPhase[phase] ??= []).push(shown - (event.atMs - event.queueMs));
  }
  const latency: Partial<Record<InputPhase, Distribution>> = {};
  for (const [phase, values] of Object.entries(byPhase))
    latency[phase as InputPhase] = distribution(values);

  const recorded = run.work();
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
      };
    });

  return {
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
      rendered: rendered.length,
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
  start(label: string): void;
  stop(): PerfRunSummary;
}

declare global {
  interface Window {
    __crystalPerf?: E2EPerfProbe;
  }
}

/** Publish the probe on the window the E2E driver executes in. */
export function installE2EPerfProbe(
  currentDoc: () => WorkspaceDoc | null,
): () => void {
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
    sceneBoards: (sceneId) =>
      isModernBenchScene(sceneId) ? MODERN_BENCH_SCENES[sceneId].boards : null,
    setAccessibilityMirror: (enabled) =>
      useCanvasAccessibilityStore.getState().setEnabled(enabled),
    setViewport: (viewport) =>
      useViewportStore.getState().setViewport(viewport),
    state: () => {
      const doc = currentDoc();
      const graph = doc?.getPages()[0]?.sceneGraph;
      const { x, y, scale } = useViewportStore.getState();
      return {
        nodes: graph?.getAllNodes().size ?? 0,
        roots: graph?.getRootIds().length ?? 0,
        selected: useSelectionStore.getState().selection.targets.size,
        viewport: { x, y, scale },
        firstRoot: firstRootPosition(graph),
        origin: (doc && getWorkspaceOriginKind(doc.id)) ?? 'unknown',
        backend: doc?.backend ?? 'unknown',
        domElements: document.getElementsByTagName('*').length,
        rendererFailures: [...rendererFailures],
        accessibilityMirror: useCanvasAccessibilityStore.getState().enabled,
      };
    },
    start,
    stop,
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
    console.error = consoleError;
    if (active) {
      active.stop();
      active = null;
    }
    if (window.__crystalPerf === probe) delete window.__crystalPerf;
  };
}
