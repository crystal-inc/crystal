import type { SceneGraph } from '@repo/engine/scene';
import type {
  SceneRasterizerViewportV1,
  SceneRasterizerSelectionFitV1,
} from './SceneRasterizer';
import { frameSceneSelection, type FitResult } from './capture/frameSelection';

/** Fit an isolated candidate and move its roots onto the output camera. */
export function fitSceneSelection(
  graph: SceneGraph,
  rootIds: readonly string[],
  nodeIds: readonly string[],
  viewport: SceneRasterizerViewportV1,
  fit: SceneRasterizerSelectionFitV1,
): FitResult {
  const result = frameSceneSelection(graph, rootIds, nodeIds, viewport, fit);
  if (!result.ok) return result;
  const { bounds } = result.framing;
  // Keep component definitions and ancestor context in the same coordinate system.
  if (bounds.x !== 0 || bounds.y !== 0) {
    for (const id of graph.getRootIds()) {
      const transform = graph.getNode(id)!.components.transform;
      graph.updateComponent(
        id,
        'transform',
        {
          x: transform.x - bounds.x,
          y: transform.y - bounds.y,
        },
        { preserveFractionalTransform: true },
      );
    }
  }
  return result;
}
