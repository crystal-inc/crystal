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
  // `0` in this harness today — see `collect.ts`'s doc comment for why there
  // is no safe external read of them yet, and why that is a recorded gap
  // rather than a fabricated number.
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

/**
 * One (scene, script, phase, metric) observation.
 *
 * `metric` is the stable identifier a CI gate keys off; `label` is the
 * plain-language string a human reads in a report. They are deliberately
 * never the same string — see `labels.ts`.
 */
export interface PerfResult {
  target: 'node-headless';
  scene: string;
  script: string;
  phase: string;
  metric: string;
  label: string;
  value: number;
  unit: PerfUnit;
  lowerIsBetter: true;
}
