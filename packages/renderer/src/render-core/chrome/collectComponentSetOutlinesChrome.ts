import { computeCombinedBounds } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import {
  hasMultipleVariants,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { FlatChromeRect } from './encodeChrome';

/** Persistent rectangular chrome for Component Sets containing 2+ variants. */
export function collectComponentSetOutlinesChrome({
  graph,
}: {
  graph: SceneGraphLike;
}): FlatChromeRect[] {
  const outlines: FlatChromeRect[] = [];
  for (const node of graph.getAllNodes().values()) {
    if (
      !hasComponent(node, 'componentSet') ||
      !hasMultipleVariants(node.id, (id) => graph.getChildren(id))
    ) {
      continue;
    }
    const bounds = computeCombinedBounds(graph, new Set([node.id]));
    outlines.push({
      x: bounds.x,
      y: bounds.y,
      w: bounds.width,
      h: bounds.height,
    });
  }
  return outlines;
}
