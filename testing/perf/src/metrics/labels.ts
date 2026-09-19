import type { PerfMetric } from './result';

/**
 * Plain-language label per metric identifier — what a human reads, never the
 * identifier itself. `collect.test.ts` asserts `label !== metric` for every
 * emitted record specifically to stop an identifier leaking into the
 * human-facing field.
 *
 * Typed as `Record<PerfMetric, string>` rather than `Record<string, string>`
 * so this map is exhaustive over the closed metric set in `result.ts` — a
 * metric added to `PERF_METRICS` without a matching entry here fails to
 * compile instead of silently falling back to its raw identifier.
 */
export const METRIC_LABELS: Record<PerfMetric, string> = {
  effectiveSceneGraph: 'times the whole scene was re-derived',
  resolveSceneTarget: 'times we looked for the element under the cursor',
  hitTestGrab: 'times selection handles were tested',
  deltaBytes: 'data sent to the renderer',
  deltaRecords: 'elements sent to the renderer',
  chromeBytes: 'interface data (selection, handles, labels)',
  geometryPatches: 'elements recomputed',
  geometryPasses: 'geometry recompute passes',
  dirtyNodes: 'elements considered changed',
  dirtyTouches: 'component fields considered changed',
  framesRendered: 'frames drawn',
  framesSignalled: 'times the renderer was woken',
  hostApplyCalls: 'pushes to the renderer',
  hostBulkCount: 'full-scene resends',
  hostRenderCalls: 'render requests',
};
