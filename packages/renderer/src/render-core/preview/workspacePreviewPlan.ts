import {
  fitBoundsToViewport,
  getNodeRotatedVisualBounds,
  type Bounds,
} from '@repo/engine/geometry';
import { isInertContainer } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

export interface WorkspacePreviewPlan {
  viewport: { x: number; y: number; scale: number };
  contentBounds: Bounds | null;
  background: string;
}

export interface CreateWorkspacePreviewPlanInput {
  graph: SceneGraphLike | null;
  width: number;
  height: number;
  fillRatio: number;
  maxScale: number;
  background: string;
}

/**
 * Produces the deterministic first-page camera for a workspace preview.
 *
 * The scene walk deliberately starts at ordered roots instead of using the
 * graph map: hidden ancestors suppress their complete subtree, and preview
 * framing stays independent of the editor's current viewport.
 */
export function createWorkspacePreviewPlan(
  input: CreateWorkspacePreviewPlanInput,
): WorkspacePreviewPlan {
  const { graph, width, height, fillRatio, maxScale, background } = input;
  const contentBounds = graph === null ? null : collectVisibleVisualBounds(graph);

  if (contentBounds === null) {
    return {
      viewport: { x: width / 2, y: height / 2, scale: 1 },
      contentBounds: null,
      background,
    };
  }

  return {
    viewport: fitBoundsToViewport(contentBounds, { width, height }, {
      fillRatio,
      maxScale,
      minScale: 0,
    }),
    contentBounds,
    background,
  };
}

function collectVisibleVisualBounds(graph: SceneGraphLike): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible) return;

    // Groups are traversal-only containers; their children carry the rendered
    // visual bounds. Other containers can paint themselves and must contribute.
    if (!isInertContainer(node)) {
      const bounds = getNodeRotatedVisualBounds(graph, id);
      if (bounds.width !== 0 || bounds.height !== 0) {
        minX = Math.min(minX, bounds.x);
        minY = Math.min(minY, bounds.y);
        maxX = Math.max(maxX, bounds.x + bounds.width);
        maxY = Math.max(maxY, bounds.y + bounds.height);
      }
    }

    for (const childId of graph.getChildIds(id)) visit(childId);
  };

  for (const rootId of graph.getRootIds()) visit(rootId);

  return minX === Infinity
    ? null
    : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
