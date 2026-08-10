import type { BaseNode } from "@repo/engine/nodes";
import type { NodeComponentOverride } from "../../core/PresenceProvider";
import type { GeometryProjectionEnvironment } from "../../geometry-projection/environment";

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
}

export interface GeometryProjectionDiagnostic {
  readonly kind: "non-convergence";
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedIds: readonly string[];
}

export interface GeometryProjectionResult {
  readonly patches: SceneGeometryPlan;
  readonly passes: number;
  readonly diagnostics: readonly GeometryProjectionDiagnostic[];
}

export interface GeometryStageContext {
  readonly baseRead: GeometryReadView;
  readonly read: GeometryReadView;
  readonly affectedIds: ReadonlySet<string>;
  readonly previousContainerSizes: ReadonlyMap<string, GeometrySize>;
  readonly environment?: GeometryProjectionEnvironment;
}

/** Pure extension point. A stage returns desired component values and never writes. */
export interface GeometryStage {
  readonly name: string;
  project(context: GeometryStageContext): SceneGeometryPlan;
}
