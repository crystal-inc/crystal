import { getNodeRotatedVisualBounds, unionBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
} from '../candidateRenderLimits';
import type {
  SceneRasterizerBoundaryFailureV1,
  SceneRasterizerSelectionFitV1,
  SceneRasterizerSelectionFrameV1,
  SceneRasterizerViewportV1,
} from '../SceneRasterizer';

export type FitResult =
  | {
      readonly ok: true;
      readonly viewport: SceneRasterizerViewportV1;
      readonly framing: SceneRasterizerSelectionFrameV1;
    }
  | { readonly ok: false; readonly error: SceneRasterizerBoundaryFailureV1 };

/** Read framing from settled geometry without moving or mutating the scene. */
export function frameSceneSelection(
  graph: SceneGraphLike,
  rootIds: readonly string[],
  nodeIds: readonly string[],
  viewport: SceneRasterizerViewportV1,
  fit: SceneRasterizerSelectionFitV1,
): FitResult {
  const roots = rootIds.map((id) =>
    Object.freeze({
      id,
      bounds: Object.freeze(getNodeRotatedVisualBounds(graph, id)),
    }),
  );
  const bounds = unionBounds(roots.map((root) => root.bounds));
  if (!bounds || !Object.values(bounds).every(Number.isFinite)) {
    return {
      ok: false,
      error: {
        kind: 'invalid-input',
        field: 'request.framing',
        message: 'selection has no finite visual bounds',
      },
    };
  }
  const worldExtent = Math.max(bounds.width, bounds.height);
  if (worldExtent > CANDIDATE_RENDER_LIMITS.maxWorldDimension) {
    return {
      ok: false,
      error: {
        kind: 'resource-limit',
        limit: 'dimension',
        actual: worldExtent,
        maximum: CANDIDATE_RENDER_LIMITS.maxWorldDimension,
      },
    };
  }
  const scale = Math.min(
    fit.maxScale,
    fit.maxEdgePx / Math.max(bounds.width, bounds.height, 1e-9),
  );
  if (
    !isCandidateScaledDimensionWithinLimits(bounds.width, scale) ||
    !isCandidateScaledDimensionWithinLimits(bounds.height, scale)
  ) {
    return {
      ok: false,
      error: {
        kind: 'resource-limit',
        limit: 'dimension',
        actual: Math.max(bounds.width * scale, bounds.height * scale),
        maximum: CANDIDATE_RENDER_LIMITS.maxDimension,
      },
    };
  }
  if (
    !isCandidateScaledPixelCountWithinLimits(bounds.width, bounds.height, scale)
  ) {
    return {
      ok: false,
      error: {
        kind: 'resource-limit',
        limit: 'pixel-count',
        actual: bounds.width * bounds.height * scale * scale,
        maximum: CANDIDATE_RENDER_LIMITS.maxPixels,
      },
    };
  }
  const geometry = nodeIds.map((id) =>
    Object.freeze({
      id,
      transform: Object.freeze({ ...graph.getNode(id)!.components.transform }),
    }),
  );
  return {
    ok: true,
    viewport: Object.freeze({
      ...viewport,
      scale,
      width: bounds.width,
      height: bounds.height,
    }),
    framing: Object.freeze({
      bounds: Object.freeze(bounds),
      scale,
      roots: Object.freeze(roots),
      geometry: Object.freeze(geometry),
    }),
  };
}
