/**
 * The closed v1 counter set this harness reports. Closed on purpose: a CI gate reads these
 * records by `metric` string, so one more counter is a deliberate change to this array (and
 * `labels.ts`'s exhaustive map), not something a script can invent on its own.
 * Every metric is a COUNT or a BYTE total, never a duration; see the package README's
 * "Why counters, not timings".
 */
export const PERF_METRICS = [
  // What crossed the RenderCoreHost seam; see `host/recordingHost.ts`.
  'deltaBytes',
  'deltaRecords',
  'chromeBytes',
  'hostApplyCalls',
  'hostBulkCount',
  'hostRenderCalls',
  'hostModifierPushes',
  'hostModifierIds',
  'hostProgramRegistrations',
  // What the engine's systems did; see `RenderCoreCanvasEngine.readWorkTotals`.
  'geometryPatches',
  'geometryPasses',
  'instanceTreeWalks',
  // What the document checked; see `boot/countBindingChecks.ts`.
  'tokenBindingChecks',
  // Always reported UNAVAILABLE (never a measured `0`); see `collect.ts`'s
  // `UNAVAILABLE_METRICS` for why.
  'dirtyNodes',
  'dirtyTouches',
  // The interaction-cost family: what a routed pointer/key event did. See
  // `collect.ts` for why `resolveSceneTarget` specifically is a LOWER BOUND.
  'effectiveSceneGraph',
  'resolveSceneTarget',
  'hitTestGrab',
  // The frame loop itself.
  'framesRendered',
  'framesSignalled',
  // What render-core did for agent-written programs. Always UNAVAILABLE here: no render-core
  // runs behind the recording host; see `collect.ts`'s `UNAVAILABLE_METRICS`.
  'programLiveVisible',
  'programEffectBakes',
] as const;

export type PerfMetric = (typeof PERF_METRICS)[number];

/** Every metric in the closed set is a plain count or a byte total. */
export type PerfUnit = 'count' | 'bytes';

/** The unit each metric in `PERF_METRICS` is reported in. Exhaustive over `PerfMetric`. */
export const METRIC_UNITS: Record<PerfMetric, PerfUnit> = {
  deltaBytes: 'bytes',
  deltaRecords: 'count',
  chromeBytes: 'bytes',
  hostApplyCalls: 'count',
  hostBulkCount: 'count',
  hostRenderCalls: 'count',
  hostModifierPushes: 'count',
  hostModifierIds: 'count',
  hostProgramRegistrations: 'count',
  geometryPatches: 'count',
  geometryPasses: 'count',
  instanceTreeWalks: 'count',
  tokenBindingChecks: 'count',
  dirtyNodes: 'count',
  dirtyTouches: 'count',
  effectiveSceneGraph: 'count',
  resolveSceneTarget: 'count',
  hitTestGrab: 'count',
  framesRendered: 'count',
  framesSignalled: 'count',
  programLiveVisible: 'count',
  programEffectBakes: 'count',
};

/** Fields every (scene, script, phase, metric) record carries, regardless of
 *  whether the metric was actually measured this run. */
interface PerfResultCommon {
  target: 'node-headless';
  scene: string;
  script: string;
  phase: string;
  /** The stable identifier a CI gate keys off. */
  metric: string;
  /** The plain-language string a human reads. Deliberately never `=== metric`. */
  label: string;
  unit: PerfUnit;
  lowerIsBetter: true;
}

/** A metric this run actually counted. */
export interface MeasuredPerfResult extends PerfResultCommon {
  value: number;
  unavailable: false;
}

/**
 * A metric this run did NOT measure: distinct from a measured zero. `value: null` and
 * `unavailable: true` are both REQUIRED (never omitted) so a consumer cannot read an
 * unmeasured metric as a measured zero by forgetting to check a flag: TypeScript must narrow
 * on `unavailable` before `value` type-checks as `number`, and a JSON reader sees an explicit
 * `"unavailable": true` rather than a `0` that reads identically to a real one.
 */
export interface UnavailablePerfResult extends PerfResultCommon {
  value: null;
  unavailable: true;
  /** WHY this metric could not be read THIS run, spelled out here rather
   *  than only in source comments a JSON consumer will never see. */
  reason: string;
}

/** One (scene, script, phase, metric) observation: every metric gets exactly one record of
 *  one of these two shapes for every phase that ran; which shape is not a per-run accident. */
export type PerfResult = MeasuredPerfResult | UnavailablePerfResult;

/** Informational headless wall time from pointerup through its deferred settle.
 * Separate from deterministic counters; excludes React, rasterization and IPC. */
export interface DragReleaseTiming {
  script: string;
  scene: string;
  phase: string;
  selectedCount: number;
  elapsedMs: number;
}
