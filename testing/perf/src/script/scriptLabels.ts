/**
 * Plain-language label per committed script id; the scenario-side half of the same rule
 * `metrics/labels.ts`'s `METRIC_LABELS` states for metrics: say what USER ACTION (or, where
 * the script can't honestly claim one, what MEASURED CONSEQUENCE) it exercises.
 *
 * `scripts/*.json` are read from disk, not a closed TypeScript union, so this can't get
 * `METRIC_LABELS`' compile-time exhaustiveness: `scriptLabels.test.ts` enforces it at
 * runtime instead, asserting every id from `listScriptIds()` has an entry here.
 *
 * `zoom`/`pan` are why this map exists: both scripts are built entirely from `camera` steps
 * (ONE EXACT `setViewport` call per step, not the many clamped per-event calls a real
 * wheel/pinch/scroll gesture drives) so they measure a LANDED camera position settling, not
 * the cost of ROUTING a live gesture. Their ids stay stable rather than renamed (`gates.json`
 * and other tests key off them by name); the label corrects the reading instead.
 */
export const SCRIPT_LABELS: Record<string, string> = {
  'delete-one': 'Delete selected element',
  'depart-remove':
    'removing a section of a page of Fill auto-layout sections part by part, as a large remote delete arrives',
  'drag-all': 'dragging every top-level element in the mixed 10k scene at once',
  'drag-many': 'dragging many selected elements at once',
  'drag-one': 'dragging a single selected element',
  'flex-edit':
    'resizing a layer deep in a page of Fill auto-layout sections, which reallocates nothing around it',
  'draw-rect': 'drawing a new rectangle with the shape tool, cold and warm',
  hover: 'moving the pointer over the scene with no button held',
  idle: 'the frame loop at rest: cold, warm, and a long settled tail',
  'live-programs':
    'the frame loop at rest over 50 animating program fills and one program effect',
  marquee: 'a marquee drag selecting elements on the canvas',
  'open-file':
    'opening a file of 10k mixed elements, component instances among them, until the canvas rests',
  pan: 'settling after the camera lands at an exact position: the cost a landed pan WAKES, not the cost of routing a live drag/scroll pan gesture (see the package README\'s "Scenario scripts")',
  resize: 'resizing a selected element by dragging a handle',
  rotate: 'rotating a selected element by dragging a handle',
  'undo-all':
    'undoing and redoing a move of every top-level element in the mixed 10k scene',
  'undo-with-tokens':
    'undoing a move of one element in a file with 2,000 token bindings',
  'variant-edit':
    'resizing a source layer in a component variant used by four instances',
  zoom: 'settling after the camera lands at an exact scale: the cost a landed zoom WAKES, not the cost of routing a live wheel/pinch zoom gesture (see the package README\'s "Scenario scripts")',
};
