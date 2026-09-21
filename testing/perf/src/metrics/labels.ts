import type { PerfMetric } from './result';

/**
 * Plain-language label per metric identifier, never the identifier itself (`collect.test.ts`
 * asserts `label !== metric`). Typed `Record<PerfMetric, string>` so this map is exhaustive —
 * a metric added to `PERF_METRICS` without a matching entry fails to compile.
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
