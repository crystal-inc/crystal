/**
 * The shared, source-INDEPENDENT export fidelity contract.
 *
 * Every exporter (the SVG serializer (X1), the render-core raster encoder (X2),
 * and the future Krilla PDF emitter) reports its per-ELEMENT fidelity through
 * ONE closed vocabulary defined here. Nothing in this module imports SVG / raster
 * / PDF machinery: it is the vocabulary the emitters ADOPT, not one of them.
 *
 * Design rules (frozen in the Phase-5 research gate):
 *  - Closed unions + `readonly` everywhere; a new member is a compile break, not a
 *    silent drift (see the `assertNever` switches in the tests).
 *  - "Never silent": an element is either emitted FAITHFULLY (`vector`) or its loss
 *    is REPORTED with a reason. A loss takes one of three shapes: `rasterized`
 *    (baked to pixels), `approximated` (still drawn as a representative lossy
 *    substitute, e.g. an inside/outside stroke centered, a squircle as a plain
 *    rounded corner), or `omitted` (dropped entirely). The emitter always says
 *    which, and why.
 *  - A FAILED export still carries the partial {@link ExportReport} it built before
 *    it stopped, so a caller always learns what happened per element.
 */

import type { NodeId } from '../nodes/types';

/**
 * The closed set of REASONS a single element degrades on export. The `code` is a
 * stable, testable discriminant; `detail` is an optional human-readable rider (the
 * offending property, a measured value) that never widens the closed `code`.
 *
 *  - `angular-gradient-flattened`: an angular gradient a vector format can't express.
 *  - `diamond-gradient-flattened`: a diamond gradient a vector format can't express.
 *  - `stroke-alignment-approximated`: an inside/outside stroke a format renders only centered.
 *  - `squircle-approximated`: corner-smoothing (squircle) a format can't trace exactly.
 *  - `blend-mode-unsupported`: a per-fill / per-stroke blend mode a format can't apply.
 *  - `backdrop-unsupported`: a `backgroundBlur` (backdrop) effect with no equivalent.
 *  - `arrowhead-unsupported`: a line/arrow's endpoints not emitted as geometry.
 *  - `image-attributes-dropped`: an image's fit / crop / tone / tile scale not represented.
 *  - `effect-rasterized`: a shadow / blur effect baked into a raster isolation.
 *  - `effect-rasterization-failed`: raster isolation failed; vector content survived without the effect.
 *  - `image-budget-rejected`: image bytes exist, but PDF resource budgeting omitted the image.
 *  - `effect-property-unsupported`: one property of an otherwise vector effect is omitted.
 *  - `program-unsupported`: a program Fill or program Effect, which has no vector equivalent.
 *  - `unsupported-node`: a node kind the emitter has no representation for.
 */
export type ExportDegradationCode =
  | 'angular-gradient-flattened'
  | 'diamond-gradient-flattened'
  | 'stroke-alignment-approximated'
  | 'squircle-approximated'
  | 'blend-mode-unsupported'
  | 'backdrop-unsupported'
  | 'arrowhead-unsupported'
  | 'image-attributes-dropped'
  | 'effect-rasterized'
  | 'effect-rasterization-failed'
  | 'effect-property-unsupported'
  // Produced by the vector-PDF emitter, which speaks the same vocabulary. Listed
  // here because this union IS the product's vocabulary for an export loss: a
  // code the renderer can emit and this set cannot name would have to be
  // flattened into something vaguer on the way to the user.
  | 'gradient-transform-approximated'
  | 'stroke-gradient-flattened'
  | 'image-asset-missing'
  | 'image-budget-rejected'
  | 'instance-not-vectorized'
  | 'instance-rasterized'
  | 'text-outlines-deferred'
  | 'unconverted-glyphs'
  | 'program-unsupported'
  | 'unsupported-node';

/**
 * Every {@link ExportDegradationCode}, once, as runtime data: lets consumers
 * (and the contract's own tests) iterate/validate the closed set. Kept in lockstep
 * with the union by a test that asserts the two match exactly.
 */
export const EXPORT_DEGRADATION_CODES: readonly ExportDegradationCode[] =
  Object.freeze([
    'angular-gradient-flattened',
    'diamond-gradient-flattened',
    'stroke-alignment-approximated',
    'squircle-approximated',
    'blend-mode-unsupported',
    'backdrop-unsupported',
    'arrowhead-unsupported',
    'image-attributes-dropped',
    'effect-rasterized',
    'effect-rasterization-failed',
    'effect-property-unsupported',
    'gradient-transform-approximated',
    'stroke-gradient-flattened',
    'image-asset-missing',
    'image-budget-rejected',
    'instance-not-vectorized',
    'instance-rasterized',
    'text-outlines-deferred',
    'unconverted-glyphs',
    'program-unsupported',
    'unsupported-node',
  ]);

/** A single reported fidelity loss: a closed `code` plus an optional rider. */
export interface ExportDegradation {
  readonly code: ExportDegradationCode;
  readonly detail?: string;
}

/** Build an {@link ExportDegradation}: the one place a reason object is shaped. */
export function degradation(
  code: ExportDegradationCode,
  detail?: string,
): ExportDegradation {
  return detail === undefined ? { code } : { code, detail };
}

/**
 * The per-element export outcome, a closed four-tag union:
 *  - `vector`: emitted faithfully as vector primitives; NO reason (it's not a loss).
 *  - `rasterized`: emitted, but baked to pixels because the format can't express it
 *                     as vector; the `reason` names why.
 *  - `approximated`: emitted as vector, but a LOSSY substitute (a representative
 *                     approximation still visibly drawn, e.g. an inside/outside
 *                     stroke rendered centered, corner-smoothing rendered as a plain
 *                     rounded corner). DISTINCT from `rasterized` (which bakes to
 *                     pixels) and `omitted` (which drops the element); the geometry
 *                     is present, but not exact: the `reason` names the fidelity loss.
 *  - `omitted`: NOT present in the output; the `reason` names why it was dropped.
 */
export type ExportElementOutcome =
  | { readonly kind: 'vector'; readonly nodeId: NodeId }
  | {
      readonly kind: 'rasterized';
      readonly nodeId: NodeId;
      readonly reason: ExportDegradation;
    }
  | {
      readonly kind: 'approximated';
      readonly nodeId: NodeId;
      readonly reason: ExportDegradation;
    }
  | {
      readonly kind: 'omitted';
      readonly nodeId: NodeId;
      readonly reason: ExportDegradation;
    };

/** Construct a faithful ('vector') outcome for `nodeId`. Returns the narrowed member. */
export function vectorOutcome(
  nodeId: NodeId,
): Extract<ExportElementOutcome, { kind: 'vector' }> {
  return { kind: 'vector', nodeId };
}

/** Construct a 'rasterized' outcome: emitted as pixels, with the reason it couldn't stay vector. */
export function rasterizedOutcome(
  nodeId: NodeId,
  reason: ExportDegradation,
): Extract<ExportElementOutcome, { kind: 'rasterized' }> {
  return { kind: 'rasterized', nodeId, reason };
}

/** Construct an 'approximated' outcome: drawn as vector but as a lossy substitute,
 *  with the reason it isn't exact. Still visibly rendered (unlike `omitted`). */
export function approximatedOutcome(
  nodeId: NodeId,
  reason: ExportDegradation,
): Extract<ExportElementOutcome, { kind: 'approximated' }> {
  return { kind: 'approximated', nodeId, reason };
}

/** Construct an 'omitted' outcome: dropped from the output, with the reason. */
export function omittedOutcome(
  nodeId: NodeId,
  reason: ExportDegradation,
): Extract<ExportElementOutcome, { kind: 'omitted' }> {
  return { kind: 'omitted', nodeId, reason };
}

/**
 * The resource ceilings an export can hit, including renderer scene-work limits and
 * `sides`, the longest side the file format can store.
 */
export type ResourceLimitKind = 'bytes' | 'pixels' | 'sides' | 'time' | 'scene';

/**
 * The closed set of ways an export can FAIL as a whole (distinct from a per-element
 * degradation, which does not fail the export):
 *  - `cancelled`: the caller aborted (via the plan's `AbortSignal`). NEW in this contract.
 *  - `resource-limit`: a declared byte/pixel/time ceiling was exceeded. NEW in this contract.
 *  - `failed`: a hard failure (encoder trap, unavailable backend, …).
 */
export type ExportError =
  | { readonly kind: 'cancelled' }
  | {
      readonly kind: 'resource-limit';
      readonly limit: ResourceLimitKind;
      /** The encoded file alone exceeded the budget. */
      readonly fileBytes?: true;
      readonly detail?: string;
    }
  | { readonly kind: 'failed'; readonly detail?: string };

/**
 * The ordered per-element record of an export. Outcomes appear in SCENE-TRAVERSAL
 * order (the deterministic depth-first order the exporter walks the subtree), so
 * two exports of the same scene produce identical reports. Build it with
 * {@link createExportReportBuilder}, which preserves insertion order.
 */
export interface ExportReport {
  readonly outcomes: readonly ExportElementOutcome[];
}

/** An order-preserving accumulator for an {@link ExportReport}. */
export interface ExportReportBuilder {
  /** Append one outcome; returns the builder for fluent chaining. */
  add(outcome: ExportElementOutcome): ExportReportBuilder;
  /** Snapshot the accumulated outcomes into an immutable report (independent of later adds). */
  build(): ExportReport;
}

/**
 * Create a builder that preserves insertion order. `build()` snapshots a defensive
 * copy, so a report handed out earlier never changes when the builder is added to
 * again.
 */
export function createExportReportBuilder(): ExportReportBuilder {
  const outcomes: ExportElementOutcome[] = [];
  const builder: ExportReportBuilder = {
    add(outcome) {
      outcomes.push(outcome);
      return builder;
    },
    build() {
      return Object.freeze({
        outcomes: Object.freeze([
          ...outcomes,
        ]) as readonly ExportElementOutcome[],
      });
    },
  };
  return builder;
}

/**
 * The result of an export attempt: a closed two-tag union. BOTH tags carry the
 * {@link ExportReport}: a failed export still reports what it managed per element
 * before stopping.
 */
/** Exact device-pixel framing produced alongside a node raster's encoded bytes. */
export interface RasterExportGeometry {
  readonly deviceLeft: number;
  readonly deviceTop: number;
  readonly deviceWidth: number;
  readonly deviceHeight: number;
}

export type ExportResult =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly report: ExportReport;
      readonly geometry?: RasterExportGeometry;
    }
  | {
      readonly ok: false;
      readonly error: ExportError;
      readonly report: ExportReport;
    };

/** Construct a successful {@link ExportResult}. */
export function exportOk(
  bytes: Uint8Array,
  report: ExportReport,
  geometry?: RasterExportGeometry,
): ExportResult {
  return { ok: true, bytes, report, ...(geometry ? { geometry } : {}) };
}

/** Construct a failed {@link ExportResult}: the partial report rides along. */
export function exportError(
  error: ExportError,
  report: ExportReport,
): ExportResult {
  return { ok: false, error, report };
}
