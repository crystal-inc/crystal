/**
 * The closed v1 counter set this harness reports.
 *
 * Closed on purpose: a later CI gate reads these records by `metric` string,
 * so the set a scenario CAN emit has to be fixed and small, not whatever a
 * scenario happened to touch. Adding a sixteenth counter is a deliberate
 * change to this array (and to `labels.ts`'s exhaustive map), not something a
 * new scenario script can do on its own by inventing a new field.
 *
 * Every metric here is a COUNT or a BYTE total — never a duration. See the
 * package README's "Why counters, not timings" for why: a count is a
 * function of the scene and the script, reproducible on any machine; a
 * millisecond is also a function of the machine that happened to run it.
 */
export const PERF_METRICS = [
  // What crossed the RenderCoreHost seam — see `host/recordingHost.ts`.
  'deltaBytes',
  'deltaRecords',
  'chromeBytes',
  'hostApplyCalls',
  'hostBulkCount',
  'hostRenderCalls',
  // What the engine's per-frame systems did. `geometryPatches` /
  // `geometryPasses` / `dirtyNodes` / `dirtyTouches` are always reported as
  // UNAVAILABLE (`UnavailablePerfResult`, never a measured `0`) in this
  // harness today — see `collect.ts`'s `UNAVAILABLE_METRICS` for why there is
  // no safe external read of them yet, and why that is a recorded gap rather
  // than a fabricated number.
  'geometryPatches',
  'geometryPasses',
  'dirtyNodes',
  'dirtyTouches',
  // The interaction-cost family — what a routed pointer/key event did. See
  // `collect.ts` for why `resolveSceneTarget` specifically is a LOWER BOUND.
  'effectiveSceneGraph',
  'resolveSceneTarget',
  'hitTestGrab',
  // The frame loop itself.
  'framesRendered',
  'framesSignalled',
] as const;

export type PerfMetric = (typeof PERF_METRICS)[number];

/** Every metric in the closed set is a plain count or a byte total. */
export type PerfUnit = 'count' | 'bytes' | 'ms';

/** The unit each metric in `PERF_METRICS` is reported in. Exhaustive over `PerfMetric`. */
export const METRIC_UNITS: Record<PerfMetric, PerfUnit> = {
  deltaBytes: 'bytes',
  deltaRecords: 'count',
  chromeBytes: 'bytes',
  hostApplyCalls: 'count',
  hostBulkCount: 'count',
  hostRenderCalls: 'count',
  geometryPatches: 'count',
  geometryPasses: 'count',
  dirtyNodes: 'count',
  dirtyTouches: 'count',
  effectiveSceneGraph: 'count',
  resolveSceneTarget: 'count',
  hitTestGrab: 'count',
  framesRendered: 'count',
  framesSignalled: 'count',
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
 * A metric in the closed `PERF_METRICS` set that this run did NOT measure —
 * distinct from a measured zero, and distinguishable without inspecting
 * anything but this record.
 *
 * `value` is `null` (never `0`) and `unavailable` is `true` on every such
 * record — both fields REQUIRED, never omitted — so a consumer cannot read
 * an unmeasured metric as a measured zero by forgetting to check a flag: a
 * TypeScript reader is forced to narrow on `unavailable` before `value`
 * type-checks as `number`, and a JSON/non-TS reader (a CI gate, a report
 * script) sees an explicit `"unavailable": true` sitting next to `"value":
 * null` rather than a `0` that reads identically to a real one. See
 * `collect.ts`'s `UNAVAILABLE_METRICS` for which metrics this applies to and
 * why — always exactly `geometryPatches` / `geometryPasses` / `dirtyNodes` /
 * `dirtyTouches` as of this harness, per the package README's "What is
 * always 0 here, and why" (that section is now inaccurate by its title —
 * these are no longer reported AS `0`).
 */
export interface UnavailablePerfResult extends PerfResultCommon {
  value: null;
  unavailable: true;
  /** WHY this metric could not be read THIS run, spelled out here rather
   *  than only in source comments a JSON consumer will never see. */
  reason: string;
}

/**
 * One (scene, script, phase, metric) observation — either `MeasuredPerfResult`
 * or `UnavailablePerfResult`. Every metric in `PERF_METRICS` gets exactly one
 * record of one of these two shapes for every phase that ran; which shape is
 * NOT a per-run accident — see `collect.ts`.
 */
export type PerfResult = MeasuredPerfResult | UnavailablePerfResult;
