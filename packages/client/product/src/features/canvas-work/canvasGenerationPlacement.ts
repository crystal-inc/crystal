import type { SceneGraphLike } from '@repo/engine/scene';

export type CanvasGenerationPlacement = Readonly<{
  x: number;
  y: number;
  width: number;
}>;

const CANVAS_GENERATION_GAP = 80;
const CANVAS_GENERATION_WIDTH = 960;

/** Place generated work in a column clear of every existing root. */
export function canvasGenerationPlacement(
  graph: SceneGraphLike,
): CanvasGenerationPlacement {
  let rightEdge: number | null = null;
  for (const rootId of graph.getRootIds()) {
    const transform = graph.getNode(rootId)?.components.transform;
    if (transform === undefined) continue;
    const edge = transform.x + transform.width;
    rightEdge = rightEdge === null ? edge : Math.max(rightEdge, edge);
  }
  return Object.freeze({
    x: rightEdge === null ? 0 : rightEdge + CANVAS_GENERATION_GAP,
    y: 0,
    width: CANVAS_GENERATION_WIDTH,
  });
}
