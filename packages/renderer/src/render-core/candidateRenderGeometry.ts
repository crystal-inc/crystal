import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  LocalScene,
  type SceneGraph,
  type SceneGraphLike,
  type LocalSceneComponentPatch,
} from '@repo/engine/scene';
import { createNativeSceneComponentContext } from '@repo/engine/serialization';
import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import type { InstanceOverrideResolutionContext } from './delta/instanceOverrideWire';
import { mergedEntries } from './preview/mergeLocalScene';
import {
  projectWireAutoLayout,
  MAX_WIRE_LAYOUT_PASSES,
} from './delta/projectWireAutoLayout';
import { createInstanceTextLayoutProjection } from '../systems/sceneGeometry/instanceTextLayoutProjection';
import {
  SceneGeometryProjection,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  type GeometryProjectionResult,
} from '../systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
  geometryValueEqual,
  withResizedGeometry,
} from '../systems/sceneGeometry/readPlan';
import { markCurrentFlexFractionalTransform } from '../systems/sceneGeometry/types';
import type { CandidateRenderReadinessFailureV1 } from './candidateRenderContracts';
import type {
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../text-metrics';
import type { TextMeasurementAdmission } from '../text-metrics/types';
import { TextLayoutMetricsError } from '../text-metrics';
import { createDefaultGeometryStages } from '../systems/sceneGeometry/defaultStages';
import { graphemeBoundaries } from '../shapes/text/graphemeBoundaries';
import { measureTextIntrinsic } from '../systems/sceneGeometry/textIntrinsicSize';
import { verticalAlignBlockOffset } from '../shapes/text/verticalAlign';
import type { GeometryProjectionEnvironment } from '../geometry-projection/environment';
import type { UnwrappedRun } from '../shapes/text/wrap';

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
        | { readonly kind: 'layout-unsettled' }
        | { readonly kind: 'text-measurement-unavailable' }
      >;
    };

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function metricsFailure(
  error: TextLayoutMetricsError,
): CandidateRenderGeometryResultV1 {
  return Object.freeze({
    ok: false,
    failure: Object.freeze({
      kind: 'text-measurement-unavailable',
      reason: error.kind,
      message: error.message,
    }),
  });
}

/**
 * Project candidate geometry against one session-owned render-core metrics
 * authority. The recording wrapper is intentional: normal interactive
 * geometry may retain the previous box when synchronous metrics are briefly
 * unavailable, but an isolated candidate has no previous authoritative box.
 */
export function prepareCandidateRenderGeometryWithMetrics(
  graph: SceneGraph,
  provider: TextLayoutMetricsProvider,
): CandidateRenderGeometryResultV1 {
  return prepareRenderGeometry({
    graph,
    localScene: new LocalScene(graph),
    provider,
    resolution: createNativeSceneComponentContext(graph),
    apply: (plan) => writeGeometryPlan(graph, plan),
  });
}

export type PreparedCandidateRenderReadResultV1 =
  | { readonly ok: true; readonly graph: SceneGraphLike }
  | Extract<CandidateRenderGeometryResultV1, { readonly ok: false }>;

/** Settle one call-owned projection without changing the document or worker replica. */
export function prepareCandidateRenderGeometryReadWithMetrics(
  graph: SceneGraph,
  localScene: LocalScene,
  provider: TextLayoutMetricsProvider,
  resolution: InstanceOverrideResolutionContext,
): PreparedCandidateRenderReadResultV1 {
  if (!localScene.isBasedOn(graph) || !localScene.isEmpty())
    throw new Error(
      'Prepared render geometry requires a fresh scene over its graph.',
    );
  const read = effectiveSceneGraph(graph, localScene);
  const owner = localScene.forOwner(Symbol('prepared-render-geometry'), {
    role: 'derived-background',
  });
  const result = prepareRenderGeometry({
    graph: read,
    localScene,
    provider,
    resolution,
    apply: (plan) =>
      owner.batch(() => {
        for (const [id, patch] of plan) {
          const node = read.getNode(id);
          if (node) owner.overrideNode(id, withResizedGeometry(node, patch));
        }
      }),
  });
  return result.ok ? { ok: true, graph: read } : result;
}

function prepareRenderGeometry({
  graph,
  localScene,
  provider,
  resolution,
  apply,
}: {
  graph: SceneGraphLike;
  localScene: LocalScene;
  provider: TextLayoutMetricsProvider;
  resolution: InstanceOverrideResolutionContext;
  apply(plan: ReadonlyMap<string, LocalSceneComponentPatch>): void;
}): CandidateRenderGeometryResultV1 {
  let unavailable: TextLayoutMetricsError | null = null;
  const strictProvider: TextLayoutMetricsProvider = Object.freeze({
    internFont(family: string, weight: number, italic: boolean) {
      try {
        return provider.internFont(family, weight, italic);
      } catch (error) {
        const failure =
          error instanceof TextLayoutMetricsError
            ? error
            : new TextLayoutMetricsError(
                `candidate font ${family} ${weight}${italic ? ' italic' : ''} is not registered`,
              );
        unavailable ??= failure;
        throw failure;
      }
    },
    measureText(request: TextLayoutMetricsRequest) {
      try {
        return provider.measureText(request);
      } catch (error) {
        const failure =
          error instanceof TextLayoutMetricsError
            ? error
            : new TextLayoutMetricsError(
                `candidate renderer could not measure node ${request.nodeId}`,
              );
        unavailable ??= failure;
        throw failure;
      }
    },
  });
  const environment: GeometryProjectionEnvironment = Object.freeze({
    createMeasureContext: () => ({
      font: '',
      measureText() {
        throw new TextLayoutMetricsError(
          'candidate geometry requested a non-renderer text measurer',
        );
      },
    }),
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => runs,
    segmentGraphemes: graphemeBoundaries,
    resolveAutoLayoutBaseline(
      node: BaseNode,
      admission: TextMeasurementAdmission,
    ) {
      if (!hasComponent(node, 'text')) return undefined;
      let metrics;
      try {
        metrics = measureTextIntrinsic(
          strictProvider,
          node.id,
          node.components.text,
          node.components.transform,
          undefined,
          admission,
        );
      } catch (error) {
        if (error instanceof TextLayoutMetricsError) unavailable ??= error;
        throw error;
      }
      const firstLine = metrics.firstLine;
      if (!firstLine) return null;
      return (
        verticalAlignBlockOffset({
          autoResize: node.components.text.autoResize,
          verticalAlign: node.components.text.verticalAlign,
          boxHeight: node.components.transform.height,
          contentBlockSize: metrics.logicalSize.height,
        }) + firstLine.baselineFromTop
      );
    },
    compareCodeUnits,
    createStages: createDefaultGeometryStages,
  });
  const projected = new SceneGeometryProjection({
    maxPasses: CANDIDATE_RENDER_READINESS_LIMITS.maxGeometryPasses,
    // Like a cold canvas projection, a candidate prepares the whole scene once.
    maxTextMeasurementBytesPerPass: MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
    environment,
    textLayoutMetrics: strictProvider,
  }).project(graphGeometryRead(graph));
  if (unavailable) return metricsFailure(unavailable);
  const limit = projected.diagnostics.find(
    ({ kind }) => kind === 'text-measurement-limit',
  );
  if (limit) {
    return metricsFailure(
      new TextLayoutMetricsError(
        `candidate geometry admitted ${limit.admittedBytes ?? 0} of ${limit.maxBytes ?? 0} bytes before rejecting ${limit.firstRejectedNodeId ?? 'an unknown node'}`,
        'measurement-limit-exceeded',
      ),
    );
  }
  if (projected.diagnostics.length > 0) return nonConvergenceFailure(projected);
  apply(projected.patches);
  // The mirror resolves occurrence text and enclosing physical Flex on the wire.
  // Prepare that same layout before framing; it must not change the picture afterwards.
  const textProjection = createInstanceTextLayoutProjection(
    strictProvider,
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  );
  const wire = projectWireAutoLayout(
    mergedEntries(localScene).map(({ node }) => node),
    graph,
    resolution,
    localScene,
    textProjection,
  );
  if (unavailable) return metricsFailure(unavailable);
  if (
    textProjection &&
    (textProjection.deferredInstanceIds.size > 0 ||
      textProjection.refusedKeys.size > 0)
  ) {
    return metricsFailure(
      new TextLayoutMetricsError(
        'candidate occurrence text exceeded its whole-scene batch budget',
        'measurement-limit-exceeded',
      ),
    );
  }
  if (!wire.converged)
    return {
      ok: false,
      failure: {
        kind: 'layout-unsettled',
        passes: MAX_WIRE_LAYOUT_PASSES,
        stages: ['wire-auto-layout'],
      },
    };
  const wirePlan = new Map<string, LocalSceneComponentPatch>();
  for (const [id, node] of wire.nodes) {
    if (
      !geometryValueEqual(
        graph.getNode(id)!.components.transform,
        node.components.transform,
      )
    )
      wirePlan.set(
        id,
        markCurrentFlexFractionalTransform(
          withResizedGeometry(graph.getNode(id)!, {
            transform: node.components.transform,
          }),
        ),
      );
  }
  apply(wirePlan);
  return { ok: true };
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

function commitCandidateGeometry(
  graph: SceneGraph,
  result: GeometryProjectionResult,
): CandidateRenderGeometryResultV1 {
  if (result.diagnostics.length > 0) return nonConvergenceFailure(result);
  writeGeometryPlan(graph, result.patches);
  return { ok: true };
}

/**
 * Settle a candidate scene's derived geometry before it is rasterized.
 *
 * Production candidate rasterization calls this only with a projection whose
 * explicit environment belongs to the candidate host session. The default is
 * retained for direct geometry tests and legacy non-rasterizer callers.
 */
export function prepareCandidateRenderGeometry(
  graph: SceneGraph,
  projection: SceneGeometryProjection = new SceneGeometryProjection({
    maxPasses: CANDIDATE_RENDER_READINESS_LIMITS.maxGeometryPasses,
  }),
): CandidateRenderGeometryResultV1 {
  const result = projection.project(graphGeometryRead(graph));
  return commitCandidateGeometry(graph, result);
}
