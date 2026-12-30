import type { ConstraintBaselines } from './constraintBaselines';
import type { BaseNode, TextCreationProperties } from '@repo/engine/nodes';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';
import type {
  TextLayoutMetricsProvider,
  TextMeasurementAdmission,
} from '../../text-metrics/types';
import { NO_STAGE_TIMINGS, type StageTiming } from '../../core/frameTiming';
import type {
  GeometryInvalidationFact,
  GeometryQuantityRef,
} from './dependencyGraph';

export interface GeometryReadView {
  getNode(id: string): BaseNode | undefined;
  getParentId(id: string): string | null | undefined;
  getChildIds(parentId: string): readonly string[];
  getRootIds(): readonly string[];
  /** Live reads expose a monotonic source revision for stale-plan rejection. */
  getRevision?(): number | string;
}

/**
 * Precision intent follows the patch object that the current-Flex stage made.
 * A WeakSet keeps that internal origin out of the public component-patch shape.
 */
const CURRENT_FLEX_FRACTIONAL_TRANSFORMS = new WeakSet<object>();

export function markCurrentFlexFractionalTransform<T extends object>(
  patch: T,
): T {
  CURRENT_FLEX_FRACTIONAL_TRANSFORMS.add(patch);
  return patch;
}

export function isCurrentFlexFractionalTransform(
  patch: object | undefined,
): boolean {
  return patch !== undefined && CURRENT_FLEX_FRACTIONAL_TRANSFORMS.has(patch);
}

export type SceneGeometryPlan = ReadonlyMap<string, NodeComponentOverride>;

export interface GeometrySize {
  readonly width: number;
  readonly height: number;
}

export type GeometryTransformField = 'x' | 'y' | 'width' | 'height';
export interface GeometryOutputScope {
  readonly nodeId: string;
  readonly field: GeometryTransformField;
  readonly value?: number;
  readonly resourceVersion?: object;
  readonly inputs: readonly GeometryQuantityRef[];
}
export interface GeometryOutputTracking {
  baselineResource(nodeId: string, version: object): void;
  beginStage(): void;
  defer(nodeId: string): void;
  report(scope: GeometryOutputScope): void;
  unknown(nodeId: string, field: GeometryTransformField): void;
}

export interface GeometryProjectionOptions {
  /** Last private derived plan, relative to this same canonical read. Resume
   * measurement at its resolved boxes; this grants no publication authority. */
  readonly initialPatches?: SceneGeometryPlan;
  /**
   * `initialPatches` asked one node at a time, for an incremental projection
   * over `settledPatches`: it resumes only the nodes it re-solves.
   */
  readonly initialPatch?: (id: string) => NodeComponentOverride | undefined;
  /**
   * The geometry each node was last settled at, as patches over this same
   * canonical read: the private results a previous projection left. An
   * incremental projection reads every node it does not re-solve at this
   * geometry (the canonical one can be stale: a document written without
   * layout keeps its solved boxes only here), and compares a container's new
   * size against it to decide whether the container's children need laying
   * out again. Without it the canonical geometry is the reference.
   */
  readonly settledPatches?: ReadonlyMap<string, LocalSceneComponentPatch>;
  /** Opt-in causal output evaluation; absent for authored previews. */
  readonly outputTracking?: GeometryOutputTracking;
  readonly invalidatedIds?: readonly string[];
  /**
   * Solve exactly these nodes, reading every other node as it stands. For a
   * self-contained subtree whose geometry nothing outside it reads or sets.
   */
  readonly scopeIds?: readonly string[];
  /**
   * A slot for the worklist planned from `invalidatedIds` over the prepared
   * graph. The caller owns it and its validity: it holds one only while the
   * graph and the ids it was planned from still stand, because the closure
   * and its order are topology alone. Filled on the first projection; read on
   * the next, which then plans nothing.
   */
  readonly plannedWorklist?: {
    tasks?: readonly GeometryQuantityRef[];
    /** The hierarchy orders of the nodes `tasks` reach, sorted once. */
    orders?: Map<'top-down' | 'bottom-up', readonly string[]>;
  };
  /** Quantity-level facts; permutations and duplicates are canonicalized. */
  readonly invalidations?: readonly GeometryInvalidationFact[];
  /** Nodes off the canvas (a departing subtree): never laid out again. */
  readonly offCanvas?: (id: string) => boolean;
  /** Deterministic scheduler work cap, independent from wall-clock time. */
  readonly maxTasks?: number;
  /**
   * This call's aggregate text budget, in place of the projection's default.
   * A whole-scene projection costs the whole scene anyway; deferring its text
   * only repeats that cost on every following frame.
   */
  readonly maxTextMeasurementBytes?: number;
  /** Caller-owned occurrence work and physical text share one admission ceiling. */
  readonly textMeasurementAdmission?: TextMeasurementAdmission;
  /**
   * Bracket each stage of the fixpoint and report the totals on the result.
   * Off by default: a clock reading per stage per PASS is exactly the kind of
   * cost that must not sit inside a production frame, and the numbers are only
   * ever read by a registered profiler sink.
   */
  readonly measureStages?: boolean;
  readonly constraintBaselines?: ConstraintBaselines;
  readonly previousContainerSizes?: ReadonlyMap<string, GeometrySize>;
  /**
   * The current stored typing style for the one locally edited text node.
   * A completely empty PM document has no run marks of its own.
   */
  readonly activeTextCreationProperties?: {
    readonly nodeId: string;
    readonly value: TextCreationProperties;
  };
}

export interface GeometryCoreProjectionDiagnostic {
  readonly kind:
    | 'non-convergence'
    | 'cycle'
    | 'budget-exceeded'
    | 'invalid-input'
    | 'missing-bounds'
    | 'resource-pending'
    | 'stale-revision'
    | 'text-measurement-limit';
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedIds: readonly string[];
  readonly resourceKeys?: readonly string[];
  readonly executedTaskCount?: number;
  readonly taskCap?: number;
  readonly period?: number;
  readonly repeatedAtPass?: number;
  readonly cyclePath?: readonly GeometryQuantityRef[];
  readonly inputDiagnostics?: readonly {
    readonly code: string;
    readonly path: string;
  }[];
  /**
   * The deterministic ordered prefix whose documents fit may commit. The
   * first rejected node and every later text node keep their existing boxes;
   * this diagnostic makes that partial readiness explicit to callers, and
   * `deferredIds` names the part of it a later projection can still settle.
   */
  readonly maxBytes?: number;
  readonly admittedBytes?: number;
  readonly firstRejectedNodeId?: string;
  readonly firstRejectedBytes?: number;
  /**
   * Every node whose measurement fit the per-request limit but not what was
   * left of the pass, in code-unit order: the boxes a later projection still
   * owes. A node too large for any single request is not listed: no pass
   * could ever admit it.
   */
  readonly deferredIds?: readonly string[];
  /** Every node the pass charged and measured, in code-unit order. */
  readonly admittedIds?: readonly string[];
}

export type GeometryProjectionDiagnostic = GeometryCoreProjectionDiagnostic;

export interface GeometryProjectionResult {
  readonly patches: SceneGeometryPlan;
  readonly passes: number;
  readonly diagnostics: readonly GeometryProjectionDiagnostic[];
  /**
   * Per-stage wall time, summed ACROSS passes: empty unless `measureStages`
   * asked for it. Summed across passes because a stage's cost is what it cost
   * this frame; which pass it was spent in is a question nobody has asked.
   */
  readonly stageDurations: readonly StageTiming[];
  /**
   * Present when the projection read nodes it did not re-solve at their
   * settled geometry (`settledPatches`): the nodes it DID re-solve from
   * canonical input, including their sizes.
   */
  readonly solvedIds?: ReadonlySet<string>;
  /** Nodes whose x/y were read from canonical input, including children
   * positioned by their parent while retaining their settled size. */
  readonly canonicalPositionIds?: ReadonlySet<string>;
}

/**
 * What the geometry fixpoint DID on one frame: the three numbers a profiler
 * needs to tell a scene that has settled from one that is rewriting itself.
 *
 * A frame that runs the projection and finds nothing to change reports
 * `patches: 0` with `passes: 1` (the one pass that proved it). A frame that
 * skips the projection entirely reports zeros for all three, so "the fixpoint
 * did not run" and "the fixpoint ran and converged immediately" stay distinct.
 */
export interface GeometryFrameStats {
  /** Nodes the fixpoint wrote a component patch for. */
  readonly patches: number;
  /** Passes run before the plan stopped changing (0 when it did not run). */
  readonly passes: number;
  /** Non-convergence diagnostics: the plan still moving at the pass cap. */
  readonly nonConvergence: number;
  /** Per-stage wall time (ms): empty unless the frame was being measured. */
  readonly stages: readonly StageTiming[];
}

/** The all-zero {@link GeometryFrameStats}: the fixpoint did not run this frame. */
export const ZERO_GEOMETRY_FRAME_STATS: GeometryFrameStats = Object.freeze({
  patches: 0,
  passes: 0,
  nonConvergence: 0,
  stages: NO_STAGE_TIMINGS,
});

export interface GeometryStageContext {
  readonly baselineResource?: (nodeId: string, version: object) => void;
  readonly deferOutput?: (nodeId: string) => void;
  readonly reportOutput?: (scope: GeometryOutputScope) => void;
  readonly baseRead: GeometryReadView;
  readonly read: GeometryReadView;
  readonly affectedIds: ReadonlySet<string>;
  /** False for an affected container its parent only places: it keeps its settled layout. */
  readonly resolves?: (id: string) => boolean;
  /**
   * `affectedIds` in hierarchy order (depth, then the environment's id order),
   * computed once per projection. Read it through `orderedAffectedIds`.
   */
  readonly orderedAffectedIds?: (
    direction: 'top-down' | 'bottom-up',
  ) => readonly string[];
  readonly constraintBaselines?: ConstraintBaselines;
  readonly previousContainerSizes: ReadonlyMap<string, GeometrySize>;
  readonly environment?: GeometryProjectionEnvironment;
  /** Canonical sizing authority resolved once by the projection coordinator. */
  readonly textLayoutMetrics: TextLayoutMetricsProvider | null;
  readonly activeTextCreationProperties:
    GeometryProjectionOptions['activeTextCreationProperties'] | undefined;
  /** One ledger shared by every stage in this fixpoint pass. */
  readonly textMeasurementAdmission: TextMeasurementAdmission;
  /** Publish a typed diagnostic without making the stage itself stateful. */
  readonly reportDiagnostic: (diagnostic: GeometryProjectionDiagnostic) => void;
}

/** Asked between units of work: true to suspend there until resumed. */
export type GeometryStepPause = () => boolean;

/** Pure extension point. A stage returns desired component values and never writes. */
export interface GeometryStage {
  readonly name: string;
  project(context: GeometryStageContext): SceneGeometryPlan;
  /** `project`, suspendable at `pause` (see `projectSteps` on the projection). */
  projectSteps?(
    context: GeometryStageContext,
    pause: GeometryStepPause,
  ): Generator<void, SceneGeometryPlan, void>;
}

/** Run a suspendable computation to its end without suspending. */
export function drainSteps<T>(steps: Generator<void, T, void>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
