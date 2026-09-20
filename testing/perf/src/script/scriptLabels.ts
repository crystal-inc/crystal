/**
 * Plain-language label per committed script id — what a human reads, never
 * the id itself. This is the scenario-side half of the same rule
 * `metrics/labels.ts`'s `METRIC_LABELS` states for metrics: a name a human
 * reads should say what USER ACTION (or, where the script cannot honestly
 * claim one, what MEASURED CONSEQUENCE) it exercises — not restate its own
 * mechanism.
 *
 * `scripts/*.json` are read from disk (`scriptCatalog.ts`'s `listScriptIds`),
 * not declared as a closed TypeScript union the way `PerfMetric` is — so this
 * map cannot be `Record<ScriptId, string>` and get `METRIC_LABELS`'
 * compile-time exhaustiveness for free. `__tests__/script/scriptLabels.test.ts`
 * is the runtime equivalent: it asserts every id `listScriptIds()` returns
 * has an entry here, so an added script with no label fails a test instead of
 * silently falling back to its raw id.
 *
 * `zoom` and `pan` are the two entries this map exists to correct. Both
 * scripts are built entirely from `camera` steps (see `scripts/zoom.json`,
 * `scripts/pan.json`, and `runScript.ts`'s `runCamera`), which move the
 * viewport through ONE EXACT `CanvasStateProvider.setViewport` call per step
 * — not the many clamped, per-pointer-event `setViewport` calls a real
 * wheel/pinch gesture drives through `NavigationHandler.handleWheel`. What
 * these two scripts measure is therefore the cost of everything a landed
 * camera position WAKES — layout, chrome, LOD, culling — settling once at an
 * exact target, not the cost of ROUTING a real gesture's many intermediate
 * events. Their ids were kept stable rather than renamed: `gates.json`
 * declares a gate keyed on the `pan` script id, and this package's own tests
 * (`scriptCatalog.test.ts`, `scaling.test.ts`) key off both ids by name — a
 * rename would touch the gate declaration and every test alongside it for a
 * naming-accuracy fix with no behavioural change behind it. A label read
 * alongside the id, exactly where `METRIC_LABELS` already reads alongside a
 * metric id, corrects what a reader takes away without moving anything a
 * committed file or a gate is keyed on.
 */
export const SCRIPT_LABELS: Record<string, string> = {
  'drag-many': 'dragging many selected elements at once',
  'drag-one': 'dragging a single selected element',
  'draw-rect': 'drawing a new rectangle with the shape tool, cold and warm',
  hover: 'moving the pointer over the scene with no button held',
  idle: 'the frame loop at rest — cold, warm, and a long settled tail',
  marquee: 'a marquee drag selecting elements on the canvas',
  pan: 'settling after the camera lands at an exact position — the cost a landed pan WAKES, not the cost of routing a live drag/scroll pan gesture (see the package README\'s "Scenario scripts")',
  resize: 'resizing a selected element by dragging a handle',
  rotate: 'rotating a selected element by dragging a handle',
  zoom: 'settling after the camera lands at an exact scale — the cost a landed zoom WAKES, not the cost of routing a live wheel/pinch zoom gesture (see the package README\'s "Scenario scripts")',
};
