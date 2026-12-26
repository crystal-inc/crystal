import type { PerfMetric } from './result';

/**
 * Plain-language label per metric identifier, never the identifier itself (`collect.test.ts`
 * asserts `label !== metric`). Typed `Record<PerfMetric, string>` so this map is exhaustive:
 * a metric added to `PERF_METRICS` without a matching entry fails to compile.
 *
 * This is the string a reader sees in a pull-request comment and nothing else explains it
 * there, so a label states the metric's SCOPE as well as its subject. The three
 * interaction-cost metrics carry theirs for that reason: counting opens only inside
 * `InteractionLayer.route`, so identical work done on a frame is not in these numbers.
 */
export const METRIC_LABELS: Record<PerfMetric, string> = {
  effectiveSceneGraph:
    'scene projections built: input events only, never frame work',
  resolveSceneTarget:
    'full scene-target resolutions (selected or hit elements): input events only',
  hitTestGrab:
    'pointer hit-tests for a grabbable element: input events only, never frame work',
  deltaBytes: 'data sent to the renderer',
  deltaRecords: 'elements sent to the renderer',
  chromeBytes: 'interface data (selection, handles, labels)',
  geometryPatches: 'elements recomputed',
  geometryPasses: 'geometry recompute passes',
  instanceTreeWalks: 'component instances resolved from scratch',
  tokenBindingChecks: 'token bindings checked',
  dirtyNodes: 'elements considered changed',
  dirtyTouches: 'component fields considered changed',
  framesRendered: 'frames drawn',
  framesSignalled: 'times the renderer was woken',
  hostApplyCalls: 'pushes to the renderer',
  hostBulkCount: 'full-scene resends',
  hostRenderCalls: 'render requests',
  hostModifierPushes:
    'live-preview commands sent to the renderer: group definition/update or per-element fallback',
  hostModifierIds:
    'element identifiers sent in live previews: group membership once, or per-element fallback every update',
  hostProgramRegistrations:
    'program definitions sent to the renderer: a changed definition is sent again',
  programLiveVisible: 'animating programs on screen (renderer-side, per frame)',
  programEffectBakes: 'program-effect content bakes (renderer-side)',
};
