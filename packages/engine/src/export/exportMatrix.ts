/**
 * The feature-support matrix — the frozen (format × feature) → expected-outcome
 * table, as DATA. It is the single source of truth the exporters' Task-5.2 tests
 * assert against, so a format that silently drops a feature (or over-claims one)
 * fails against this table rather than against prose.
 *
 * The four cell outcomes mirror {@link ExportElementOutcome} minus the node id:
 *  - `vector`       — the format represents the feature FAITHFULLY (no degradation).
 *  - `rasterized`   — the format can't express it as vector, so it bakes it to pixels
 *                     and reports the named reason.
 *  - `approximated` — the format draws the feature as vector but as a lossy substitute
 *                     (still visibly rendered — e.g. an inside/outside stroke centered,
 *                     a squircle as a plain rounded corner) and reports the reason.
 *  - `omitted`      — the format can't represent it AND can't faithfully isolate-bake
 *                     it (e.g. a backdrop blur depends on cross-element screen content),
 *                     so it drops the feature and reports the reason.
 *
 * Grounding of each column:
 *  - `svg`      — vector primitives; degradations are exactly the audited SVG lossy
 *                 kinds. Inside/outside strokes draw centered and corner smoothing
 *                 draws as a plain rounded corner → `approximated` (still drawn, not
 *                 exact). Angular / diamond gradients have no SVG vector equivalent
 *                 and the pure engine can't bake them → `omitted` (dropped). Backdrop
 *                 blur, an unapplied blend mode, endpoints, and dropped image
 *                 attributes are likewise `omitted`.
 *  - `png`/`jpg`— render-core paints every feature natively to pixels → always
 *                 `vector` (faithful; there is no per-element loss in a raster paint).
 *  - `pdf`      — the frozen Krilla contract: solid/linear/radial paints, per-side
 *                 border contours, squircle paths, arrowhead paths, blend modes,
 *                 and cropped image nodes are NATIVE vector; angular/diamond
 *                 gradients flatten; shadows/blur reduce to one declared
 *                 rasterized isolation.
 *
 * The `Record<ExportTargetFormat, Record<ExportFeature, …>>` shape makes the table
 * TOTAL at compile time — every format must map every feature.
 */

import type { ExportDegradationCode } from './ExportResult';
import type { ExportTargetFormat } from './ExportPlan';

/**
 * The closed set of node / paint / text / effect features the matrix classifies.
 * These are the fidelity-relevant axes the Phase-5 audit named per format.
 */
export type ExportFeature =
  | 'solid-fill'
  | 'linear-gradient'
  | 'radial-gradient'
  | 'angular-gradient'
  | 'diamond-gradient'
  | 'inside-outside-stroke'
  | 'corner-smoothing'
  | 'blend-mode'
  | 'drop-shadow'
  | 'inner-shadow'
  | 'layer-blur'
  | 'background-blur'
  | 'arrowhead'
  | 'image-node'
  | 'image-adjustments'
  | 'text';

/** Every {@link ExportFeature}, once, as runtime data for iteration/validation. */
export const EXPORT_FEATURES: readonly ExportFeature[] = Object.freeze([
  'solid-fill',
  'linear-gradient',
  'radial-gradient',
  'angular-gradient',
  'diamond-gradient',
  'inside-outside-stroke',
  'corner-smoothing',
  'blend-mode',
  'drop-shadow',
  'inner-shadow',
  'layer-blur',
  'background-blur',
  'arrowhead',
  'image-node',
  'image-adjustments',
  'text',
]);

/** A matrix cell: the expected per-element outcome for one (format × feature). */
export type ExportMatrixOutcome =
  | { readonly kind: 'vector' }
  | { readonly kind: 'rasterized'; readonly reason: ExportDegradationCode }
  | { readonly kind: 'approximated'; readonly reason: ExportDegradationCode }
  | { readonly kind: 'omitted'; readonly reason: ExportDegradationCode };

/** The total feature-support table. */
export type ExportMatrix = Readonly<
  Record<
    ExportTargetFormat,
    Readonly<Record<ExportFeature, ExportMatrixOutcome>>
  >
>;

const VECTOR: ExportMatrixOutcome = { kind: 'vector' };
const rasterized = (reason: ExportDegradationCode): ExportMatrixOutcome => ({
  kind: 'rasterized',
  reason,
});
const approximated = (reason: ExportDegradationCode): ExportMatrixOutcome => ({
  kind: 'approximated',
  reason,
});
const omitted = (reason: ExportDegradationCode): ExportMatrixOutcome => ({
  kind: 'omitted',
  reason,
});

/** Every raster feature is painted natively → faithful vector on both raster targets. */
const RASTER_ALL_VECTOR: Readonly<Record<ExportFeature, ExportMatrixOutcome>> =
  Object.freeze(
    Object.fromEntries(EXPORT_FEATURES.map((f) => [f, VECTOR])) as Record<
      ExportFeature,
      ExportMatrixOutcome
    >,
  );

export const EXPORT_FEATURE_MATRIX: ExportMatrix = Object.freeze({
  svg: Object.freeze({
    'solid-fill': VECTOR,
    'linear-gradient': VECTOR,
    'radial-gradient': VECTOR,
    'angular-gradient': omitted('angular-gradient-flattened'),
    'diamond-gradient': omitted('diamond-gradient-flattened'),
    'inside-outside-stroke': approximated('stroke-alignment-approximated'),
    'corner-smoothing': approximated('squircle-approximated'),
    'blend-mode': omitted('blend-mode-unsupported'),
    'drop-shadow': VECTOR,
    'inner-shadow': VECTOR,
    'layer-blur': VECTOR,
    'background-blur': omitted('backdrop-unsupported'),
    arrowhead: omitted('arrowhead-unsupported'),
    'image-node': VECTOR,
    'image-adjustments': omitted('image-attributes-dropped'),
    text: VECTOR,
  }),
  png: RASTER_ALL_VECTOR,
  jpg: RASTER_ALL_VECTOR,
  pdf: Object.freeze({
    'solid-fill': VECTOR,
    'linear-gradient': VECTOR,
    'radial-gradient': VECTOR,
    'angular-gradient': rasterized('angular-gradient-flattened'),
    'diamond-gradient': rasterized('diamond-gradient-flattened'),
    // The PDF emitter approximates a non-center stroke as a CENTERED stroke and
    // records `stroke-alignment-approximated` (it does not use `border_contour`) —
    // so this is `approximated`, not faithful `vector`.
    'inside-outside-stroke': approximated('stroke-alignment-approximated'),
    'corner-smoothing': VECTOR,
    'blend-mode': VECTOR,
    'drop-shadow': rasterized('effect-rasterized'),
    'inner-shadow': rasterized('effect-rasterized'),
    'layer-blur': rasterized('effect-rasterized'),
    // A backdrop blur samples cross-element screen content a minimal subtree bake
    // can't capture — the emitter OMITS it (`BackdropOmitted` → `backdrop-unsupported`),
    // it does NOT rasterize it. Matches the SVG cell + the emitter's own test.
    'background-blur': omitted('backdrop-unsupported'),
    arrowhead: VECTOR,
    'image-node': VECTOR,
    'image-adjustments': VECTOR,
    text: VECTOR,
  }),
});

/** Read one (format × feature) cell from the frozen matrix. */
export function exportMatrixCell(
  format: ExportTargetFormat,
  feature: ExportFeature,
): ExportMatrixOutcome {
  return EXPORT_FEATURE_MATRIX[format][feature];
}
