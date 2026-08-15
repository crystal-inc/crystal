import type { SceneGraph } from '@repo/engine/scene';
import {
  SceneGeometryProjection,
  type GeometryProjectionResult,
} from '../systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../systems/sceneGeometry/readPlan';
import type { CandidateRenderReadinessFailureV1 } from './candidateRenderContracts';

export const CANDIDATE_RENDER_READINESS_LIMITS = Object.freeze({
  maxGeometryPasses: 8,
  maxSettleFrames: 240,
});

export type CandidateRenderGeometryResultV1 =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly failure: Extract<
        CandidateRenderReadinessFailureV1,
        { readonly kind: 'layout-unsettled' }
      >;
    };

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function nonConvergenceFailure(
  result: GeometryProjectionResult,
): CandidateRenderGeometryResultV1 {
  const stages = Object.freeze(
    [
      ...new Set(result.diagnostics.flatMap((diagnostic) => diagnostic.stages)),
    ].sort(compareCodeUnits),
  );
  return Object.freeze({
    ok: false,
    failure: Object.freeze({
      kind: 'layout-unsettled',
      passes: result.passes,
      stages,
    }),
  });
}

export function prepareCandidateRenderGeometry(
  graph: SceneGraph,
  projection: SceneGeometryProjection = new SceneGeometryProjection({
    maxPasses: CANDIDATE_RENDER_READINESS_LIMITS.maxGeometryPasses,
  }),
): CandidateRenderGeometryResultV1 {
  const result = projection.project(graphGeometryRead(graph));
  if (result.diagnostics.length > 0) return nonConvergenceFailure(result);
  writeGeometryPlan(graph, result.patches);
  return Object.freeze({ ok: true });
}
