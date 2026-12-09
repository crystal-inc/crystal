/**
 * Live performance data/controller for the editor devtools Performance tab.
 * Frame subscriptions and recording stay alive for the lifetime of the devtools
 * root, while the 10Hz derived-view tick exits immediately when this tab is not
 * visible.
 */

import { useRef, useState, useCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { readInstrumentation } from '@repo/renderer/render-core/instrumentation/renderInstrumentation';
import {
  EMPTY_INPUT_LATENCY_READOUT,
  summariseInputLatency,
  type InputLatencyReadout,
} from '@repo/renderer';
import {
  TRACE_CLOCKS,
  TRACE_PROBES,
  type TraceClockId,
  type TraceProbeId,
} from '@repo/renderer/render-core/trace';
import {
  FRAME_BUDGET_MS,
  computeFrameTimeStats,
  computePresentedFrameTimeStats,
  computePassBreakdown,
  computeTsStageBreakdown,
  computeFrameBudgetSplit,
  computeAvgBudgetSplit,
  computeCurrentFrameSummary,
  EMPTY_BUDGET_SPLIT,
  computeGeometryReadout,
  computeGeometryStageBreakdown,
  computeSystemBreakdown,
  computeFrameAttribution,
  computeGpuReadout,
  EMPTY_GPU_READOUT,
  computeWakeRows,
  computeWakeTotals,
  computeInteractionCosts,
  latencySpikeMs,
  windowLatencySamples,
  EMPTY_GEOMETRY_READOUT,
  lastRenderedFrame,
  renderedFrames,
  laneReadout,
  partitionLoafForFrame,
  loafStats,
  captureSpike,
  pushBounded,
  serializeNdjson,
  type ProfilerFrame,
  type SpikeCapture,
  type FrameBudgetSplit,
  type PassBreakdown,
  type TsStageBreakdown,
  type CurrentFrameSummary,
  type GeometryReadout,
  type FrameAttribution,
  type GpuReadout,
  type InteractionCostRow,
  type LaneReadout,
  type NamedStageRow,
  type WakeRow,
  type LoafStats,
  type TimedLoafEntry,
} from './profilerReducers';
import {
  subscribeFrameMetrics,
  subscribeProfilerBackend,
  getProfilerBackend,
  readProfilerCanvasViewport,
  setDebugTilesOverlay,
  getDebugTilesOverlay,
  setPhantomCheckOverlay,
  getPhantomCheckOverlay,
  type ProfilerBackend,
} from './frameMetricsBus';
import { subscribeReactProfiler } from './reactProfilerBus';
import { ContinuousProfileRecorder } from './ContinuousProfileRecorder';
import {
  getClientHost,
  type NativeInvokeTimingSample,
  type ProfileRecordingHost,
  type ProfileRecordingStart,
} from '@/platform';
import { saveFile } from '@/platform/saveFile';
import { paintSparkline } from './paintSparkline';
import {
  EMPTY_NATIVE_QUEUE_READOUT,
  nativeQueueReadout,
  type NativeQueueReadout,
} from './nativeQueueReadout';

type ProfileRecordingQualification = NonNullable<
  ProfileRecordingStart['qualification']
>;

/** Rolling sparkline window (frames) — ~2.5s at 60fps. */
const WINDOW_FRAMES = 150;
/** Rolling average window for the breakdowns + avg budget bar (frames). */
export const AVG_FRAMES = 30;
/** DOM-refresh cadence (ms) — sample every frame, repaint at ~10Hz. */
const REFRESH_MS = 100;
/** Max recorded frames before the oldest are dropped (OOM guard). */
const RECORD_CAP = 10_000;
/** Max pinned spikes kept. */
const SPIKE_CAP = 20;
/** Max recent LoAF entries kept in the lane. */
const LOAF_CAP = 12;
/** Completed native state commits retained for the live queue distribution. */
const NATIVE_QUEUE_CAP = 150;
/**
 * Input→paint latency (ms) that arms a capture by default. Well past a frame
 * budget: the point is to catch a gesture that visibly did not track the hand,
 * not every frame that ran long.
 */
const DEFAULT_LATENCY_TRIGGER_MS = 100;

function observedRefreshInterval(
  frames: readonly ProfilerFrame[],
): number | 'unknown' {
  const intervals = frames
    .map((frame) => frame.deltaMs)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((left, right) => left - right);
  if (intervals.length === 0) return 'unknown';
  return intervals[Math.floor(intervals.length / 2)]!;
}

function recordingQualification(
  backend: ProfilerBackend,
  frames: readonly ProfilerFrame[],
): ProfileRecordingQualification {
  const viewport = readProfilerCanvasViewport();
  const positiveOrUnknown = (value: number | undefined): number | 'unknown' =>
    value !== undefined && Number.isFinite(value) && value > 0
      ? value
      : 'unknown';
  const tsRouting = TRACE_PROBES['ts-routing'] as TraceProbeId;
  const inputToPresent = TRACE_PROBES['input-to-present'] as TraceProbeId;
  const enabledProbes =
    backend === 'render-core' ? [tsRouting, inputToPresent] : [tsRouting];
  return Object.freeze({
    buildMode: import.meta.env.PROD ? 'production' : 'development',
    viewport: Object.freeze({
      deviceWidth: positiveOrUnknown(viewport?.deviceWidth),
      deviceHeight: positiveOrUnknown(viewport?.deviceHeight),
      devicePixelRatio: positiveOrUnknown(viewport?.devicePixelRatio),
      observedRefreshIntervalMs: observedRefreshInterval(frames),
    }),
    profilerMode: 'light',
    enabledProbes: Object.freeze(enabledProbes),
    probes: Object.freeze([
      Object.freeze({ probeId: tsRouting, state: 'supported', trusted: true }),
      Object.freeze({
        probeId: inputToPresent,
        state: backend === 'render-core' ? 'supported' : 'unknown',
        trusted: backend === 'render-core',
      }),
    ]),
    clocks: Object.freeze([
      Object.freeze({
        clockId: TRACE_CLOCKS['performance-now'] as TraceClockId,
        state: 'supported',
        trusted: true,
        synchronized: false,
      }),
    ]),
  });
}

/** Why a recording started, when input latency is what started it. */
export interface LatencyTrigger {
  /** The confirmed latency that crossed the threshold (ms). */
  latencyMs: number;
  /** When it resolved, on the profiler's clock. */
  atMs: number;
}

/** A snapshot of the derived views the DOM renders, computed at the refresh tick. */
export interface OverlayView {
  frameMs: number[];
  p50: number;
  p95: number;
  max: number;
  overBudget: number;
  /** Native presented-frame cadence; empty on hosts that cannot measure it. */
  presentedFrameMs: number[];
  presentedP50: number;
  presentedP95: number;
  presentedMax: number;
  presentedOverBudget: number;
  current: PassBreakdown;
  avg: PassBreakdown;
  tsCurrent: TsStageBreakdown;
  tsAvg: TsStageBreakdown;
  budgetCurrent: FrameBudgetSplit;
  budgetAvg: FrameBudgetSplit;
  summary: CurrentFrameSummary | null;
  /** What the geometry fixpoint produced this frame, and across the window. */
  geometry: GeometryReadout;
  /** Per-system ms over the avg window — the drill-down behind `systems`. */
  systems: NamedStageRow[];
  /** Per-fixpoint-stage ms over the avg window — the split of `sceneGeometry`. */
  geometryStages: NamedStageRow[];
  /** How much of the newest rendered frame the pass list accounts for. */
  attribution: FrameAttribution | null;
  /** The newest GPU timing in the window, and what kind of number it is. */
  gpu: GpuReadout;
  /** Input→paint latency over the window, per gesture, pixel-confirmed. */
  latency: InputLatencyReadout;
  /** What each routed pointer event cost, and what it triggered. */
  interactions: InteractionCostRow[];
  /** Why the frames in the window ran, by source. */
  wakeRows: WakeRow[];
  /** Window totals for the wake rows. */
  wakeTotals: { signalled: number; woke: number; markAll: number };
  lanes: LaneReadout[];
  /** The GPU-submit proxy (ms) — `flushSubmitUs / 1000` of the latest frame. */
  gpuSubmitMs: number;
  loaf: LoafStats;
  recentLoaf: TimedLoafEntry[];
  /** Native queue wait + apply time omitted by the renderer's green bars. */
  nativeQueue: NativeQueueReadout;
  /** The newest sample, rendered or not — the source of `dt` and the counters. */
  last: ProfilerFrame | null;
  /** Samples in the window — one per tick of the drive loop. */
  ticks: number;
  /** Ticks in the window that produced a frame. The rest woke and did nothing. */
  renderedTicks: number;
  /** Max `blankVisibleTiles` over the window — content seen MISSING (peak). */
  blankPeak: number;
  /** Tile cache hit-rate over the window (hits / (hits+misses)); 1 = all cached. */
  cacheHitRate: number;
  /** Current blit stretch (live/bake); 1.0 = sharp, >1 = blurry. Last frame. */
  blitStretch: number;
  /** Peak blit stretch over the window — worst (blurriest) frame. */
  blitStretchPeak: number;
}

const EMPTY_VIEW: OverlayView = {
  frameMs: [],
  p50: 0,
  p95: 0,
  max: 0,
  overBudget: 0,
  presentedFrameMs: [],
  presentedP50: 0,
  presentedP95: 0,
  presentedMax: 0,
  presentedOverBudget: 0,
  current: { segments: [], totalMicros: 0 },
  avg: { segments: [], totalMicros: 0 },
  tsCurrent: { segments: [], totalMs: 0 },
  tsAvg: { segments: [], totalMs: 0 },
  budgetCurrent: EMPTY_BUDGET_SPLIT,
  budgetAvg: EMPTY_BUDGET_SPLIT,
  summary: null,
  geometry: EMPTY_GEOMETRY_READOUT,
  systems: [],
  geometryStages: [],
  attribution: null,
  gpu: EMPTY_GPU_READOUT,
  latency: EMPTY_INPUT_LATENCY_READOUT,
  interactions: [],
  wakeRows: [],
  wakeTotals: { signalled: 0, woke: 0, markAll: 0 },
  lanes: [],
  gpuSubmitMs: 0,
  loaf: { count: 0, maxDurationMs: 0, totalBlockingMs: 0 },
  recentLoaf: [],
  nativeQueue: EMPTY_NATIVE_QUEUE_READOUT,
  last: null,
  ticks: 0,
  renderedTicks: 0,
  blankPeak: 0,
  cacheHitRate: 1,
  blitStretch: 1,
  blitStretchPeak: 1,
};

/** The full live state rendered by the Performance tab. */
export interface PerformanceTabState {
  /** Measure frames while the devtools are open; the owner reports each change. */
  watchFrames: (open: boolean) => void;
  backend: ProfilerBackend;
  view: OverlayView;
  spikes: SpikeCapture[];
  /** Stable global recorder; its UI snapshot is subscribed only while visible. */
  profileRecorder: ContinuousProfileRecorder;
  /** Frames retained for the backward-compatible flat canvas export. */
  recordCount: number;
  debugTiles: boolean;
  phantomCheck: boolean;
  /** Sticky last CHECKED phantom-pixel count; `null` = enabled but not measured yet. */
  lastPhantomPixels: number | null;
  thresholdMs: number;
  /** Input→paint threshold (ms) that arms a capture. */
  latencyThresholdMs: number;
  /** What armed the current recording, when latency did. */
  latencyTrigger: LatencyTrigger | null;
  setLatencyThreshold: (ms: number) => void;
  selectedFrame: ProfilerFrame | null;
  /** The sparkline canvas ref — the tick paints into it; the container mounts it. */
  sparkRef: React.RefObject<HTMLCanvasElement | null>;
  /** Native present-cadence sparkline; absent on hosts without that metric. */
  presentSparkRef: React.RefObject<HTMLCanvasElement | null>;
  setThreshold: (ms: number) => void;
  onSparkClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  startRecording: () => void;
  stopRecording: () => void;
  exportCanvasFrames: () => void;
  setSelectedFrame: (frame: ProfilerFrame | null) => void;
  toggleDebugTiles: (checked: boolean) => void;
  togglePhantomCheck: (checked: boolean) => void;
}

export function usePerformanceTab(
  isVisible: () => boolean,
  profileRecordingHost: ProfileRecordingHost | undefined = getClientHost()
    .profileRecording,
): PerformanceTabState {
  const [profileRecorder] = useState(
    () => new ContinuousProfileRecorder(profileRecordingHost),
  );
  const [backend, setBackend] = useState<ProfilerBackend>(getProfilerBackend);
  const [view, setView] = useState<OverlayView>(EMPTY_VIEW);
  const [spikes, setSpikes] = useState<SpikeCapture[]>([]);
  const [recordCount, setRecordCount] = useState(0);
  const [debugTiles, setDebugTiles] = useState(getDebugTilesOverlay());
  const [phantomCheck, setPhantomCheck] = useState(getPhantomCheckOverlay());
  // STICKY last phantom-probe result: the probe runs only on at-rest frames, so
  // most frames carry `phantomChecked === 0`. Holding the last CHECKED value stops
  // the readout flickering to "off"/0 between probe frames. `null` = enabled but
  // not measured yet ("measuring…"); reset to null when the toggle goes off.
  const [lastPhantomPixels, setLastPhantomPixels] = useState<number | null>(
    null,
  );
  const [thresholdMs, setThresholdMs] = useState(FRAME_BUDGET_MS);
  // Input→paint threshold that ARMS a capture, in ms. Separate from the frame
  // spike threshold: one is about render cost, the other about what the hand
  // felt, and a single slider would conflate two different questions.
  const [latencyThresholdMs, setLatencyThresholdMs] = useState(
    DEFAULT_LATENCY_TRIGGER_MS,
  );
  /** The latency that armed the current recording, if one did. */
  const [latencyTrigger, setLatencyTrigger] = useState<LatencyTrigger | null>(
    null,
  );
  // A FROZEN frame the user clicked in the sparkline (or a spike row) — drives the
  // paint-breakdown drill-down panel. Null = nothing selected (panel hidden). The
  // captured `ProfilerFrame` is a stable object, so it keeps showing its breakdown
  // even after the live window has rolled past it.
  const [selectedFrame, setSelectedFrame] = useState<ProfilerFrame | null>(
    null,
  );

  // Live state held in refs — written every frame, read at the 10Hz tick.
  const windowRef = useRef<ProfilerFrame[]>([]);
  const recordRef = useRef<ProfilerFrame[]>([]);
  const recordDroppedRef = useRef(0);
  const thresholdRef = useRef(thresholdMs);
  const latencyThresholdRef = useRef(latencyThresholdMs);
  const originRef = useRef<number | null>(null);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  const presentSparkRef = useRef<HTMLCanvasElement | null>(null);
  const loafRef = useRef<TimedLoafEntry[]>([]);
  // LoAF uses the same performance-timeline clock as frame timestamps. Keeping
  // the current canvas activation point prevents dashboard stalls (including
  // buffered observer delivery) from being attached to the first later canvas
  // frame.
  const [mountedAt] = useState(() =>
    backend === 'render-core' ? performance.now() : null,
  );
  const canvasActivatedAtRef = useRef<number | null>(mountedAt);
  // LoAF entries not yet attributed to a sample. They are joined to the first
  // sample taken at or after the entry started, so an exported recording says
  // WHICH frame the browser reported as blocked rather than leaving a separate
  // list for a reader to line up by eye.
  const pendingLoafRef = useRef<TimedLoafEntry[]>([]);
  const nativeQueueSamplesRef = useRef<NativeInvokeTimingSample[]>([]);
  const frameListenerRef = useRef<((frame: ProfilerFrame) => void) | null>(
    null,
  );
  const offFramesRef = useRef<(() => void) | null>(null);
  const watchingFramesRef = useRef(false);

  // The live threshold for the per-frame spike check + the 10Hz tick. Updated
  // through the slider handler (never during render, per react-hooks/refs).
  const setThreshold = useCallback((ms: number) => {
    thresholdRef.current = ms;
    setThresholdMs(ms);
  }, []);

  const setLatencyThreshold = useCallback((ms: number) => {
    latencyThresholdRef.current = ms;
    setLatencyThresholdMs(ms);
  }, []);

  const beginProfileRecording = useCallback(
    (trigger: LatencyTrigger | null, retryFailed = false) => {
      const snapshot = profileRecorder.getSnapshot();
      if (
        snapshot.status !== 'idle' &&
        !(retryFailed && snapshot.status === 'failed')
      ) {
        return;
      }

      recordRef.current = [];
      recordDroppedRef.current = 0;
      setRecordCount(0);
      setLatencyTrigger(trigger);
      const qualification = recordingQualification(backend, windowRef.current);
      void profileRecorder.start({
        startedAtUnixMs: Date.now(),
        platform: 'webcontent',
        build: qualification.buildMode,
        qualification,
      });
    },
    [backend, profileRecorder],
  );

  // LoAF observer — captures recent long-animation-frame entries (the browser's
  // own "what blocked main thread"). Graceful no-op where unsupported.
  useMountEffect(() => {
    if (
      typeof PerformanceObserver === 'undefined' ||
      !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')
    ) {
      return;
    }
    const observer = new PerformanceObserver((list) => {
      const canvasActivatedAt = canvasActivatedAtRef.current;
      if (canvasActivatedAt === null) return;

      for (const entry of list.getEntries()) {
        const e = entry as PerformanceEntry & {
          duration: number;
          blockingDuration?: number;
        };
        if (e.startTime < canvasActivatedAt) continue;
        const captured: TimedLoafEntry = {
          startTimeMs: e.startTime,
          durationMs: e.duration,
          blockingDurationMs: e.blockingDuration ?? 0,
        };
        loafRef.current.push(captured);
        pendingLoafRef.current.push(captured);
      }
      // Both buffers are bounded: the lane shows the recent few, and the join
      // queue drains on the next sample — unless the loop is asleep, in which
      // case nothing will ever claim these and the oldest are dropped.
      if (loafRef.current.length > LOAF_CAP) {
        loafRef.current.splice(0, loafRef.current.length - LOAF_CAP);
      }
      if (pendingLoafRef.current.length > LOAF_CAP) {
        pendingLoafRef.current.splice(
          0,
          pendingLoafRef.current.length - LOAF_CAP,
        );
      }
    });
    try {
      observer.observe({
        type: 'long-animation-frame',
        buffered: true,
      } as PerformanceObserverInit);
    } catch {
      // ignore — observer type unsupported at runtime.
    }
    return () => observer.disconnect();
  });

  // Subscribe to the metrics bus + backend, accumulate into refs. Runs once;
  // the heavy DOM work happens on the throttled tick below, not here.
  useMountEffect(() => {
    const reconcileBackend = (next: ProfilerBackend): void => {
      setBackend(next);
      if (next === 'render-core') {
        canvasActivatedAtRef.current = performance.now();
        loafRef.current = [];
        pendingLoafRef.current = [];
        return;
      }

      canvasActivatedAtRef.current = null;

      // Canvas readouts describe the currently mounted engine. Drop stale live
      // presentation data on editor teardown, but deliberately retain
      // `recordRef`: the separate flat export remains available after leaving
      // the editor and the continuous recorder owns its own session history.
      windowRef.current = [];
      originRef.current = null;
      loafRef.current = [];
      pendingLoafRef.current = [];
      nativeQueueSamplesRef.current = [];
      setView(EMPTY_VIEW);
      setSpikes([]);
      setSelectedFrame(null);
      setLastPhantomPixels(null);
      setRecordCount(recordRef.current.length);
    };
    const offBackend = subscribeProfilerBackend(reconcileBackend);
    // The backend can change after render read `getProfilerBackend()` but before
    // this mount subscription exists. Subscribe first, then reconcile the
    // current value through the same transition path so no activity edge is
    // lost and the LoAF activation epoch matches the live canvas.
    reconcileBackend(getProfilerBackend());
    const offReact = subscribeReactProfiler((commit) => {
      profileRecorder.recordReactCommit(commit);
    });
    const offNativeQueue =
      getClientHost().performanceDiagnostics?.subscribeNativeInvokeTiming(
        (sample) => {
          if (sample.command !== 'frame_commit') return;
          const samples = nativeQueueSamplesRef.current;
          samples.push(sample);
          if (samples.length > NATIVE_QUEUE_CAP) {
            samples.splice(0, samples.length - NATIVE_QUEUE_CAP);
          }
        },
      ) ?? (() => undefined);
    // Frames are measured only while the devtools are open: an attached
    // listener arms the engine's frame sampling and its per-frame pixel
    // readback, which the closed panel has no use for.
    frameListenerRef.current = (published) => {
      if (originRef.current === null) originRef.current = published.timestampMs;
      // Join the browser's long-animation-frame reports to the sample they
      // landed in. The published sample is shared with every other subscriber,
      // so the joined copy is a new object rather than a mutation of it.
      const { attributed, remaining } = partitionLoafForFrame(
        pendingLoafRef.current,
        published.timestampMs,
      );
      pendingLoafRef.current = remaining;
      const frame: ProfilerFrame =
        attributed.length > 0 ? { ...published, loaf: attributed } : published;
      profileRecorder.recordRenderFrame(frame);
      // STICKY phantom: only refresh the readout on a frame that actually RAN the
      // probe (`phantomChecked === 1`); other frames keep the last value rather
      // than reverting the display to "off".
      if (frame.snapshot.phantomChecked === 1) {
        setLastPhantomPixels(frame.snapshot.phantomPixels);
      }
      // Rolling window for the live views.
      const w = windowRef.current;
      w.push(frame);
      if (w.length > WINDOW_FRAMES) w.splice(0, w.length - WINDOW_FRAMES);
      // LATENCY-TRIGGERED CAPTURE. A recording armed on render cost shows the
      // frames the renderer found expensive; this arms on what the USER felt,
      // which is the whole reason the metric exists. A confirmed latency over
      // the threshold starts recording if nothing is recording already, so the
      // window around a bad gesture is retained rather than reconstructed from
      // memory afterwards.
      const latencySpike = latencySpikeMs(frame, latencyThresholdRef.current);
      const recorderSnapshot = profileRecorder.getSnapshot();
      if (
        latencySpike !== null &&
        recorderSnapshot.available &&
        recorderSnapshot.status === 'idle'
      ) {
        beginProfileRecording({
          latencyMs: latencySpike,
          atMs: frame.timestampMs,
        });
      }
      // Spike capture (uses the live threshold ref so the slider takes effect now).
      const spike = captureSpike(
        frame,
        originRef.current,
        thresholdRef.current,
      );
      if (spike) {
        setSpikes((prev) => {
          const next = [spike, ...prev];
          return next.length > SPIKE_CAP ? next.slice(0, SPIKE_CAP) : next;
        });
      }
      // Recording buffer (bounded).
      if (profileRecorder.getSnapshot().status === 'recording') {
        const { buffer, dropped } = pushBounded(
          recordRef.current,
          frame,
          RECORD_CAP,
        );
        recordRef.current = buffer;
        recordDroppedRef.current += dropped;
      }
    };
    if (watchingFramesRef.current)
      offFramesRef.current = subscribeFrameMetrics(frameListenerRef.current);
    return () => {
      offBackend();
      offReact();
      offNativeQueue();
      offFramesRef.current?.();
      offFramesRef.current = null;
      frameListenerRef.current = null;
    };
  });

  const watchFrames = useCallback((open: boolean) => {
    watchingFramesRef.current = open;
    if (open && !offFramesRef.current && frameListenerRef.current)
      offFramesRef.current = subscribeFrameMetrics(frameListenerRef.current);
    else if (!open && offFramesRef.current) {
      offFramesRef.current();
      offFramesRef.current = null;
    }
  }, []);

  // 10Hz DOM refresh: recompute the derived views from the window ref + the
  // worker instrumentation snapshot + the LoAF buffer, and paint the sparkline.
  // Only runs while the Performance tab is visible.
  useMountEffect(() => {
    const tick = (): void => {
      if (!isVisible()) return;
      const frames = windowRef.current;
      const ft = computeFrameTimeStats(frames, thresholdRef.current);
      const presented = computePresentedFrameTimeStats(
        frames,
        thresholdRef.current,
      );
      // Every render-core number below reads a SNAPSHOT, and an idle tick still
      // carries the last completed frame's snapshot. Summing over ticks would
      // charge that frame once per tick that followed it, so anything derived
      // from render-core reads the rendered samples only. `last` stays the
      // newest sample either way — it is what `dt` and the counters belong to.
      const rendered = renderedFrames(frames);
      const avgFrames = rendered.slice(-AVG_FRAMES);
      const shellFrames = frames.filter((frame) => frame.rendered !== false);
      const avgShellFrames = shellFrames.slice(-AVG_FRAMES);
      const last = frames.length ? frames[frames.length - 1]! : null;
      const lastRendered = lastRenderedFrame(frames);
      const instr = readInstrumentation();
      const flushSubmitMs = lastRendered
        ? lastRendered.snapshot.flushSubmitUs / 1000
        : 0;
      // Tile-health signals over the window: peak BLANK visible tiles (content the
      // user saw missing — the "tiles wait for interaction" symptom) and the tile
      // cache HIT-RATE (a low rate = eviction churn / constant re-raster). Both are
      // invisible in the per-pass timings; they're the headline correctness signals.
      let blankPeak = 0;
      let hits = 0;
      let misses = 0;
      let blitStretchPeak = 1;
      for (const f of rendered) {
        if (f.snapshot.blankVisibleTiles > blankPeak)
          blankPeak = f.snapshot.blankVisibleTiles;
        hits += f.snapshot.cacheHits;
        misses += f.snapshot.cacheMisses;
        const s = f.snapshot.blitStretchMilli / 1000;
        if (s > blitStretchPeak) blitStretchPeak = s;
      }
      const cacheHitRate = hits + misses > 0 ? hits / (hits + misses) : 1;
      const blitStretch = lastRendered
        ? lastRendered.snapshot.blitStretchMilli / 1000
        : 1;
      setView({
        frameMs: ft.frameMs,
        p50: ft.stats.p50,
        p95: ft.stats.p95,
        max: ft.stats.max,
        overBudget: ft.overBudgetCount,
        presentedFrameMs: presented.frameMs,
        presentedP50: presented.stats.p50,
        presentedP95: presented.stats.p95,
        presentedMax: presented.stats.max,
        presentedOverBudget: presented.overBudgetCount,
        current: computePassBreakdown(
          lastRendered ? [lastRendered.snapshot] : [],
        ),
        avg: computePassBreakdown(avgFrames.map((f) => f.snapshot)),
        tsCurrent: computeTsStageBreakdown(last ? [last] : []),
        tsAvg: computeTsStageBreakdown(avgShellFrames),
        budgetCurrent: last
          ? computeFrameBudgetSplit(last)
          : EMPTY_BUDGET_SPLIT,
        budgetAvg: computeAvgBudgetSplit(avgFrames),
        summary: last ? computeCurrentFrameSummary(last) : null,
        geometry: computeGeometryReadout(frames),
        systems: computeSystemBreakdown(avgShellFrames),
        geometryStages: computeGeometryStageBreakdown(avgShellFrames),
        attribution: lastRendered
          ? computeFrameAttribution(lastRendered.snapshot)
          : null,
        gpu: computeGpuReadout(frames),
        latency: summariseInputLatency(windowLatencySamples(frames)),
        interactions: computeInteractionCosts(frames),
        wakeRows: computeWakeRows(frames),
        wakeTotals: computeWakeTotals(frames),
        lanes: [laneReadout('image-decode', instr.imageDecode)],
        gpuSubmitMs: flushSubmitMs,
        loaf: loafStats(loafRef.current),
        recentLoaf: [...loafRef.current],
        nativeQueue: nativeQueueReadout(nativeQueueSamplesRef.current),
        last,
        ticks: ft.tickCount,
        renderedTicks: shellFrames.length,
        blankPeak,
        cacheHitRate,
        blitStretch,
        blitStretchPeak,
      });
      if (profileRecorder.getSnapshot().status === 'recording') {
        setRecordCount(recordRef.current.length);
      }
      paintSparkline(sparkRef.current, ft.frameMs, thresholdRef.current);
      paintSparkline(
        presentSparkRef.current,
        presented.frameMs,
        thresholdRef.current,
      );
    };
    const id = window.setInterval(tick, REFRESH_MS);
    return () => window.clearInterval(id);
  });

  // Click a sparkline bar → freeze that frame for the paint-breakdown drill-down.
  // Maps the click's x-fraction across the canvas to an index in the live window
  // (read at click time), then captures that stable `ProfilerFrame`.
  const onSparkClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const frames = windowRef.current;
    if (frames.length === 0) return;
    const width = e.currentTarget.clientWidth;
    if (width <= 0) return;
    const fraction = Math.min(
      0.999,
      Math.max(0, e.nativeEvent.offsetX / width),
    );
    const index = Math.min(
      frames.length - 1,
      Math.floor(fraction * frames.length),
    );
    setSelectedFrame(frames[index] ?? null);
  }, []);

  const startRecording = useCallback(() => {
    beginProfileRecording(null, true);
  }, [beginProfileRecording]);

  const stopRecording = useCallback(() => {
    setLatencyTrigger(null);
    void profileRecorder.stop();
  }, [profileRecorder]);

  const exportCanvasFrames = useCallback(() => {
    const frames = recordRef.current;
    if (frames.length === 0) return;
    const ndjson = serializeNdjson(frames);
    void saveFile(
      ndjson,
      `render-metrics-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`,
      'application/x-ndjson',
    );
  }, []);

  const toggleDebugTiles = useCallback((checked: boolean) => {
    setDebugTiles(checked);
    setDebugTilesOverlay(checked);
  }, []);

  const togglePhantomCheck = useCallback((checked: boolean) => {
    setPhantomCheck(checked);
    setPhantomCheckOverlay(checked);
    // Clear the sticky readout so re-enabling shows "measuring…" until the first
    // at-rest probe, not a stale value.
    if (!checked) setLastPhantomPixels(null);
  }, []);

  return {
    watchFrames,
    backend,
    view,
    spikes,
    profileRecorder,
    recordCount,
    debugTiles,
    phantomCheck,
    lastPhantomPixels,
    thresholdMs,
    latencyThresholdMs,
    latencyTrigger,
    setLatencyThreshold,
    selectedFrame,
    sparkRef,
    presentSparkRef,
    setThreshold,
    onSparkClick,
    startRecording,
    stopRecording,
    exportCanvasFrames,
    setSelectedFrame,
    toggleDebugTiles,
    togglePhantomCheck,
  };
}
