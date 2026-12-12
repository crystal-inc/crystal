import {
  getNodeRotatedVisualBounds,
  unionBounds,
  type Bounds,
} from '../geometry';
import type { SceneGraphLike } from './SceneGraphLike';
import { visibleVisualBoxes } from './visibleVisualBoxes';

/**
 * World-space bounding box enclosing everything a page actually paints, or
 * `null` for a page with no visible content.
 *
 * The walk starts at the ordered roots rather than iterating the node map so a
 * hidden ancestor suppresses its complete subtree, matching what a viewer
 * sees, not what the document contains. Inert containers (component sets) are
 * traversal-only: they never paint themselves, so only their children
 * contribute. Per-node geometry is the rotation-aware VISUAL box, so strokes
 * and effect reach are inside the result.
 *
 * Independent of any viewport: this answers "how big is the artwork", which is
 * what zoom-to-fit, full-page export and offscreen preview framing all need.
 */
export function getVisibleContentBounds(graph: SceneGraphLike): Bounds | null {
  return unionBounds(visibleVisualBoxes(graph, graph.getRootIds()));
}

/**
 * The world rectangle the camera frames to show the layers `ids` name: each
 * one in FULL, as its selection box shows it. A layer's own visual box counts
 * even while it is hidden, and so does what it paints outside an ancestor that
 * clips it; what its subtree paints counts as far as the layer's own clipping
 * lets it show (rotation, strokes and effect reach included). Pass the drawn
 * graph (instances and auto layout resolved) to frame what the canvas shows
 * rather than the stored boxes.
 *
 * "Fit everything" is a different question, what a page PAINTS: that is
 * {@link getVisibleContentBounds}. `null` when no id resolves to a layer.
 */
export function getFramingBounds(
  graph: SceneGraphLike,
  ids: readonly string[],
): Bounds | null {
  return unionBounds(
    ids.flatMap((id) => {
      const node = graph.getNode(id);
      if (!node) return [];
      const own = getNodeRotatedVisualBounds(graph, id);
      return node.components.appearance.visible
        ? [own, ...visibleVisualBoxes(graph, graph.getChildIds(id), id)]
        : [own];
    }),
  );
}
