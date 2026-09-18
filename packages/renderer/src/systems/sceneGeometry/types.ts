import type { BaseNode, TextCreationProperties } from '@repo/engine/nodes';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';
import type {
  TextLayoutMetricsProvider,
  TextMeasurementAdmission,
} from '../../text-metrics/types';
import { NO_STAGE_TIMINGS, type StageTiming } from '../../core/frameTiming';

export interface GeometryReadView {
  getNode(id: string): BaseNode | undefined;
  getChildIds(parentId: string): readonly string[];
  getRootIds(): readonly string[];
}

export type SceneGeometryPlan = ReadonlyMap<string, NodeComponentOverride>;

export interface GeometrySize {
  readonly width: number;
  readonly height: number;
}

export interface GeometryProjectionOptions {
  readonly invalidatedIds?: readonly string[];
  /**
   * Bracket each stage of the fixpoint and report the totals on the result.
   * Off by default: a clock reading per stage per PASS is exactly the kind of
   * cost that must not sit inside a production frame, and the numbers are only
   * ever read by a registered profiler sink.
   */
  readonly measureStages?: boolean;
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

export interface GeometryNonConvergenceDiagnostic {
  readonly kind: 'non-convergence';
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedIds: readonly string[];
}

export interface GeometryTextMeasurementLimitDiagnostic {
  /**
   * The deterministic ordered prefix whose documents fit may commit. The
   * first rejected node and every later text node keep their existing boxes;
   * this diagnostic makes that partial readiness explicit to callers.
   */
  readonly kind: 'text-measurement-limit';
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedIds: readonly string[];
  readonly maxBytes: number;
  readonly admittedBytes: number;
  readonly firstRejectedNodeId: string;
  readonly firstRejectedBytes: number;
}

export type GeometryProjectionDiagnostic =
  | GeometryNonConvergenceDiagnostic
  | GeometryTextMeasurementLimitDiagnostic;

export interface GeometryProjectionResult {
  readonly patches: SceneGeometryPlan;
  readonly passes: number;
  readonly diagnostics: readonly GeometryProjectionDiagnostic[];
  /**
   * Per-stage wall time, summed ACROSS passes — empty unless `measureStages`
   * asked for it. Summed across passes because a stage's cost is what it cost
   * this frame; which pass it was spent in is a question nobody has asked.
   */
  readonly stageDurations: readonly StageTiming[];
}

/**
 * What the geometry fixpoint DID on one frame — the three numbers a profiler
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
  /** Non-convergence diagnostics — the plan still moving at the pass cap. */
  readonly nonConvergence: number;
  /** Per-stage wall time (ms) — empty unless the frame was being measured. */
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
  readonly baseRead: GeometryReadView;
  readonly read: GeometryReadView;
  readonly affectedIds: ReadonlySet<string>;
  readonly previousContainerSizes: ReadonlyMap<string, GeometrySize>;
  readonly environment?: GeometryProjectionEnvironment;
  /** Canonical sizing authority resolved once by the projection coordinator. */
  readonly textLayoutMetrics: TextLayoutMetricsProvider | null;
  readonly activeTextCreationProperties:
    | GeometryProjectionOptions['activeTextCreationProperties']
    | undefined;
  /** One ledger shared by every stage in this fixpoint pass. */
  readonly textMeasurementAdmission: TextMeasurementAdmission;
  /** Publish a typed diagnostic without making the stage itself stateful. */
  readonly reportDiagnostic: (diagnostic: GeometryProjectionDiagnostic) => void;
}

/** Pure extension point. A stage returns desired component values and never writes. */
export interface GeometryStage {
  readonly name: string;
  project(context: GeometryStageContext): SceneGeometryPlan;
}
