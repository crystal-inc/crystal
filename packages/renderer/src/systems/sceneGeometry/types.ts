import type { BaseNode, TextCreationProperties } from '@repo/engine/nodes';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';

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

export interface GeometryProjectionDiagnostic {
  readonly kind: 'non-convergence';
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedIds: readonly string[];
}

export interface GeometryProjectionResult {
  readonly patches: SceneGeometryPlan;
  readonly passes: number;
  readonly diagnostics: readonly GeometryProjectionDiagnostic[];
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
}

/** The all-zero {@link GeometryFrameStats}: the fixpoint did not run this frame. */
export const ZERO_GEOMETRY_FRAME_STATS: GeometryFrameStats = Object.freeze({
  patches: 0,
  passes: 0,
  nonConvergence: 0,
});

export interface GeometryStageContext {
  readonly baseRead: GeometryReadView;
  readonly read: GeometryReadView;
  readonly affectedIds: ReadonlySet<string>;
  readonly previousContainerSizes: ReadonlyMap<string, GeometrySize>;
  readonly environment?: GeometryProjectionEnvironment;
  readonly activeTextCreationProperties:
    | GeometryProjectionOptions['activeTextCreationProperties']
    | undefined;
}

/** Pure extension point. A stage returns desired component values and never writes. */
export interface GeometryStage {
  readonly name: string;
  project(context: GeometryStageContext): SceneGeometryPlan;
}
