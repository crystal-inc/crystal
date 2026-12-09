/**
 * The SVG round-trip fidelity matrix — the frozen (feature × round-trip stage) →
 * observed-outcome table, as DATA. It is the evidence artifact the Phase-5 gate
 * (5.11) records: for every scene feature, what the SVG IMPORT reader and the SVG
 * EXPORT writer actually do with it today. A feature that silently loses fidelity
 * (or over-claims support) fails the totality/observation test against this table
 * rather than against prose.
 *
 * This is DISTINCT from `@repo/engine/export`'s `EXPORT_FEATURE_MATRIX` (format ×
 * feature, per-element render outcomes for svg/png/jpg/pdf). This one is scoped to
 * the SVG round trip specifically — the `parseSvg → serializeNodeToSvg → parseSvg`
 * loop the round-trip property (`__tests__/import/invariants/roundtrip.invariants`)
 * exercises — and its columns are the two stages of that loop, not the render
 * targets.
 *
 * ## Cell vocabulary (3 statuses)
 *  - `supported`   — the stage represents the feature FAITHFULLY (round-trips with
 *                    no fidelity loss beyond sub-pixel numeric drift). No reason.
 *  - `degraded`    — the stage STILL carries the feature but as a lossy substitute
 *                    (inside/outside stroke drawn centered, squircle drawn rounded,
 *                    a primitive `<rect>` imported as an editable path, headless
 *                    text emitted unpositioned). The feature is visible / present,
 *                    the loss is NAMED. Every degraded cell carries a `reason` + a
 *                    `todo` naming who would close the gap.
 *  - `unsupported` — the stage CANNOT represent the feature and drops it (angular /
 *                    diamond gradient, per-side stroke on import, a slice marker on
 *                    export, constraints / auto-layout / components / tokens —
 *                    concepts with no SVG equivalent at all). Every unsupported cell
 *                    carries a `reason` + a `todo`.
 *
 * `todo`s are `TODO(owner): …` so a grep surfaces every open fidelity gap with its
 * owner. `owner` is the layer that would close it: `engine` (importer/exporter),
 * `svg-export`, `svg-import`, or `deferred` (a program-wide deferral — masks,
 * text-on-path, booleans, prototyping — never implemented incidentally).
 *
 * The `Record<FidelityFeature, Record<RoundTripStage, FidelityCell>>` shape makes
 * the table TOTAL at compile time — every feature must map BOTH stages.
 */

/** The two stages of the SVG round trip this matrix classifies. */
export type RoundTripStage = 'svg-import' | 'svg-export';

/** Every {@link RoundTripStage}, once, as runtime data for iteration. */
export const ROUND_TRIP_STAGES: readonly RoundTripStage[] = Object.freeze([
  'svg-import',
  'svg-export',
]);

/** The three fidelity statuses a cell can carry. */
export type FidelityStatus = 'supported' | 'degraded' | 'unsupported';

/**
 * One matrix cell: the OBSERVED outcome for a (feature × stage). `supported` cells
 * carry no reason/todo; `degraded`/`unsupported` cells MUST carry both (enforced by
 * the totality test).
 */
export type FidelityCell =
  | { readonly status: 'supported' }
  | {
      readonly status: 'degraded';
      readonly reason: string;
      readonly todo: string;
    }
  | {
      readonly status: 'unsupported';
      readonly reason: string;
      readonly todo: string;
    };

/**
 * The closed set of scene features the SVG round-trip classifies — node kinds,
 * paints (incl. all 4 gradients), strokes (uniform / per-side / alignment),
 * corner radius + smoothing, effects, blend mode, text (content / runs / lists /
 * paragraph align), clipping, and the doc-model features SVG can't carry
 * (constraints, auto-layout, components, tokens).
 */
export type FidelityFeature =
  | 'node-frame'
  | 'node-group'
  | 'node-rect'
  | 'node-ellipse'
  | 'node-path'
  | 'node-polygon-star'
  | 'node-line-arrow'
  | 'node-image'
  | 'node-slice'
  | 'paint-solid'
  | 'paint-linear-gradient'
  | 'paint-radial-gradient'
  | 'paint-angular-gradient'
  | 'paint-diamond-gradient'
  | 'stroke-uniform'
  | 'stroke-per-side'
  | 'stroke-alignment'
  | 'corner-radius'
  | 'corner-smoothing'
  | 'effect-drop-shadow'
  | 'effect-inner-shadow'
  | 'effect-layer-blur'
  | 'effect-background-blur'
  | 'blend-mode'
  | 'text-content'
  | 'text-runs'
  | 'text-lists'
  | 'text-paragraph-align'
  | 'clip-content'
  | 'constraints'
  | 'auto-layout'
  | 'components-instances'
  | 'tokens-bindings';

/** Every {@link FidelityFeature}, once, as runtime data for iteration/validation. */
export const FIDELITY_FEATURES: readonly FidelityFeature[] = Object.freeze([
  'node-frame',
  'node-group',
  'node-rect',
  'node-ellipse',
  'node-path',
  'node-polygon-star',
  'node-line-arrow',
  'node-image',
  'node-slice',
  'paint-solid',
  'paint-linear-gradient',
  'paint-radial-gradient',
  'paint-angular-gradient',
  'paint-diamond-gradient',
  'stroke-uniform',
  'stroke-per-side',
  'stroke-alignment',
  'corner-radius',
  'corner-smoothing',
  'effect-drop-shadow',
  'effect-inner-shadow',
  'effect-layer-blur',
  'effect-background-blur',
  'blend-mode',
  'text-content',
  'text-runs',
  'text-lists',
  'text-paragraph-align',
  'clip-content',
  'constraints',
  'auto-layout',
  'components-instances',
  'tokens-bindings',
]);

/** The total (feature × stage) fidelity table. */
export type RoundTripFidelityMatrix = Readonly<
  Record<FidelityFeature, Readonly<Record<RoundTripStage, FidelityCell>>>
>;

const SUPPORTED: FidelityCell = { status: 'supported' };
const degraded = (reason: string, todo: string): FidelityCell => ({
  status: 'degraded',
  reason,
  todo,
});
const unsupported = (reason: string, todo: string): FidelityCell => ({
  status: 'unsupported',
  reason,
  todo,
});

/**
 * The observed SVG round-trip fidelity, feature by feature. Every cell is grounded
 * in the importer (`svg-import/`) and exporter (`svg-export/`) behavior a fixture
 * in the round-trip / matrix tests exercises.
 */
export const ROUND_TRIP_FIDELITY_MATRIX: RoundTripFidelityMatrix =
  Object.freeze({
    'node-frame': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'node-group': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'node-rect': {
      'svg-import': degraded(
        'SVG <rect> imports as an editable path node — geometry faithful, primitive rect type not retained',
        'TODO(engine): import basic shapes as their primitive node type (rect/ellipse) instead of coercing to path',
      ),
      'svg-export': SUPPORTED,
    },
    'node-ellipse': {
      'svg-import': degraded(
        'SVG <ellipse>/<circle> imports as an editable path node — geometry faithful, primitive ellipse type not retained',
        'TODO(engine): import basic shapes as their primitive node type (rect/ellipse) instead of coercing to path',
      ),
      'svg-export': SUPPORTED,
    },
    'node-path': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'node-polygon-star': {
      'svg-import': degraded(
        'SVG <polygon> imports as a generic path — contour faithful, parametric polygon/star type not retained',
        'TODO(engine): recover a parametric polygon/star node from a regular <polygon> contour',
      ),
      'svg-export': SUPPORTED,
    },
    'node-line-arrow': {
      'svg-import': degraded(
        'SVG <line>/<polyline> imports as a path; SVG <marker> is skipped so no endpoints are recovered',
        'TODO(engine): import a <line> as a line node and map <marker> ends to endpoints',
      ),
      'svg-export': degraded(
        'line/arrow geometry draws; endpoints are dropped (arrowhead-unsupported)',
        'TODO(svg-export): emit arrowhead geometry (or <marker> defs) for line/arrow ends',
      ),
    },
    'node-image': {
      'svg-import': SUPPORTED,
      'svg-export': degraded(
        'image src + box emitted; fit / crop / tone adjustments / tile scale dropped (image-attributes-dropped)',
        'TODO(svg-export): bake non-fill image fit + tone adjustments before emit, or emit a rasterized snapshot',
      ),
    },
    'node-slice': {
      'svg-import': unsupported(
        'SVG has no slice/export-region concept — nothing imports to a slice node',
        'TODO(deferred): slice is a crystal-only export-region marker with no SVG equivalent',
      ),
      'svg-export': unsupported(
        'a slice marker emits no geometry and is silently absent from the SVG',
        'TODO(svg-export): report a degradation for a dropped slice marker (currently silent)',
      ),
    },
    'paint-solid': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'paint-linear-gradient': {
      'svg-import': SUPPORTED,
      'svg-export': SUPPORTED,
    },
    'paint-radial-gradient': {
      'svg-import': SUPPORTED,
      'svg-export': SUPPORTED,
    },
    'paint-angular-gradient': {
      'svg-import': unsupported(
        'SVG has no angular (conic) gradient primitive — none is ever imported',
        'TODO(deferred): SVG cannot express an angular gradient; import is not possible without rasterization',
      ),
      'svg-export': unsupported(
        'angular gradient dropped — no SVG vector equivalent (angular-gradient-flattened)',
        'TODO(svg-export): rasterize an angular gradient fill to an embedded <image>, or emit a stop approximation',
      ),
    },
    'paint-diamond-gradient': {
      'svg-import': unsupported(
        'SVG has no diamond gradient primitive — none is ever imported',
        'TODO(deferred): SVG cannot express a diamond gradient; import is not possible without rasterization',
      ),
      'svg-export': unsupported(
        'diamond gradient dropped — no SVG vector equivalent (diamond-gradient-flattened)',
        'TODO(svg-export): rasterize a diamond gradient fill to an embedded <image>',
      ),
    },
    'stroke-uniform': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'stroke-per-side': {
      'svg-import': unsupported(
        'SVG strokes are a single uniform width — a per-side stroke cannot be imported',
        'TODO(deferred): SVG has no per-side stroke; a border-region <path> would import as a generic path',
      ),
      'svg-export': SUPPORTED,
    },
    'stroke-alignment': {
      'svg-import': unsupported(
        'SVG strokes are always center-aligned — an inside/outside alignment cannot be imported',
        'TODO(deferred): SVG stroke has no alignment axis; alignment is not recoverable on import',
      ),
      'svg-export': degraded(
        'inside/outside stroke drawn as an SVG center stroke (stroke-alignment-approximated)',
        'TODO(svg-export): emit an inset/outset border contour <path> for a non-center stroke',
      ),
    },
    'corner-radius': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'corner-smoothing': {
      'svg-import': unsupported(
        'SVG rounded corners are plain arcs — corner smoothing (squircle) cannot be imported',
        'TODO(deferred): SVG cannot express squircle smoothing; only a plain radius is recoverable',
      ),
      'svg-export': degraded(
        'corner smoothing drawn as a plain rounded corner (squircle-approximated)',
        'TODO(svg-export): emit a squircle superellipse path when corner smoothing is set',
      ),
    },
    'effect-drop-shadow': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'effect-inner-shadow': {
      'svg-import': unsupported(
        'the filter importer maps only feGaussianBlur + feDropShadow — an inner shadow is not recovered',
        'TODO(engine): map the SVG inner-shadow feComposite recipe back to an innerShadow effect on import',
      ),
      'svg-export': SUPPORTED,
    },
    'effect-layer-blur': { 'svg-import': SUPPORTED, 'svg-export': SUPPORTED },
    'effect-background-blur': {
      'svg-import': unsupported(
        'SVG has no backdrop-filter concept in the filter importer — background blur is not recovered',
        'TODO(deferred): SVG backdrop-filter is not modeled; background blur has no importable primitive',
      ),
      'svg-export': unsupported(
        'backgroundBlur dropped — no SVG vector equivalent (backdrop-unsupported)',
        'TODO(deferred): backdrop blur depends on cross-element screen content; not isolatable in vector SVG',
      ),
    },
    'blend-mode': {
      'svg-import': unsupported(
        'the importer sets every fill/stroke blend mode to normal — mix-blend-mode is not read',
        'TODO(svg-import): read mix-blend-mode into the node/fill/stroke blend mode',
      ),
      'svg-export': degraded(
        'CSS blend modes emit as mix-blend-mode; render-core-only modes (linear-dodge/burn) are dropped (blend-mode-unsupported)',
        'TODO(svg-export): approximate render-core-only blend modes, or rasterize the blended subtree',
      ),
    },
    'text-content': {
      'svg-import': SUPPORTED,
      'svg-export': degraded(
        'text is drawn as outlines the renderer lays out, so the SVG reads without its fonts but carries no editable text; with no renderer a text node is left out (text-outlines-deferred)',
        'TODO(svg-export): none planned — outlines are the SVG text contract, and laying text out needs the renderer',
      ),
    },
    'text-runs': {
      'svg-import': SUPPORTED,
      'svg-export': degraded(
        'each run is drawn as outlines filled with its own paint, so the SVG carries no editable runs; with no renderer a text node is left out (text-outlines-deferred)',
        'TODO(svg-export): none planned — outlines are the SVG text contract, and laying text out needs the renderer',
      ),
    },
    'text-lists': {
      'svg-import': unsupported(
        'SVG has no list construct — bullet/ordered list structure is not importable',
        'TODO(deferred): SVG has no list semantics; list structure is not recoverable on import',
      ),
      'svg-export': unsupported(
        'headless text flattens list items to plain run lines — bullet/number structure is lost',
        'TODO(svg-export): emit list prefixes (bullets/numbers) as positioned runs via the provider path',
      ),
    },
    'text-paragraph-align': {
      'svg-import': SUPPORTED,
      'svg-export': degraded(
        'headless text does not emit text-anchor, so paragraph alignment is lost on round trip',
        'TODO(svg-export): emit text-anchor from the paragraph textAlign in the headless fallback',
      ),
    },
    'clip-content': {
      'svg-import': unsupported(
        'a group-level clip-path is ignored on import (only element-level clip-path bakes into geometry)',
        'TODO(svg-import): map a <g clip-path> onto a clip-content frame',
      ),
      'svg-export': SUPPORTED,
    },
    constraints: {
      'svg-import': unsupported(
        'SVG has no constraint concept — resize constraints are not importable',
        'TODO(deferred): SVG cannot carry constraints; not recoverable on import',
      ),
      'svg-export': unsupported(
        'constraints are a live-resize behavior with no static SVG representation — not emitted',
        'TODO(deferred): constraints have no SVG serialization; positions export statically resolved',
      ),
    },
    'auto-layout': {
      'svg-import': unsupported(
        'SVG has no flex/auto-layout concept — layout config is not importable',
        'TODO(deferred): SVG cannot carry auto-layout; only the resolved static positions exist',
      ),
      'svg-export': unsupported(
        'auto-layout exports as resolved static child positions — the layout config itself is not emitted',
        'TODO(deferred): auto-layout has no SVG serialization; only resolved geometry is emitted',
      ),
    },
    'components-instances': {
      'svg-import': unsupported(
        'SVG has no component/instance concept — components are not importable',
        'TODO(deferred): SVG cannot carry component sets/instances; not recoverable on import',
      ),
      'svg-export': unsupported(
        'an instance is not specially serialized — component/instance identity is not emitted',
        'TODO(svg-export): emit an instance as a faithful vector snapshot of its active variant',
      ),
    },
    'tokens-bindings': {
      'svg-import': unsupported(
        'SVG has no token/token concept — token bindings are not importable',
        'TODO(deferred): SVG cannot carry token bindings; not recoverable on import',
      ),
      'svg-export': unsupported(
        'a bound value exports as its resolved literal — the binding metadata is not emitted',
        'TODO(deferred): token bindings have no SVG serialization; only resolved values are emitted',
      ),
    },
  });

/** Read one (feature × stage) cell from the frozen matrix. */
export function fidelityCell(
  feature: FidelityFeature,
  stage: RoundTripStage,
): FidelityCell {
  return ROUND_TRIP_FIDELITY_MATRIX[feature][stage];
}

/** Count cells by status across the whole matrix (both stages) — the 5.11 tally. */
export function summarizeFidelity(): Record<FidelityStatus, number> {
  const tally: Record<FidelityStatus, number> = {
    supported: 0,
    degraded: 0,
    unsupported: 0,
  };
  for (const feature of FIDELITY_FEATURES) {
    for (const stage of ROUND_TRIP_STAGES) {
      tally[ROUND_TRIP_FIDELITY_MATRIX[feature][stage].status] += 1;
    }
  }
  return tally;
}
