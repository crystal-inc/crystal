import { unionBounds, type Bounds } from '../geometry';
import type { SceneGraphLike } from './SceneGraphLike';
import { visibleVisualBoxes } from './visibleVisualBoxes';

/**
 * World-space bounding box enclosing everything a page actually paints, or
 * `null` for a page with no visible content.
 *
 * The walk starts at the ordered roots rather than iterating the node map so a
 * hidden ancestor suppresses its complete subtree — matching what a viewer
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
