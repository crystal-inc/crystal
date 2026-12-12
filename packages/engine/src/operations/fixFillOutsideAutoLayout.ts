import { hasAutoLayout } from '../layout/access';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

/**
 * A Fill child that leaves its Auto Layout keeps the size it was drawn at and
 * becomes Fixed on that axis, as Figma does: outside a layout nothing fills,
 * and a stored Fill would silently come back the next time the layer is
 * dropped into one.
 *
 * Call it once the node is under its final parent. `drawnSize` is the size the
 * user saw (a layout's solved size need not be what is stored); omit it to
 * keep the stored size. Returns whether anything was written.
 */
export function fixFillOutsideAutoLayout(
  graph: SceneGraphLike,
  nodeId: string,
  drawnSize?: { readonly width: number; readonly height: number },
): boolean {
  const node = graph.getNode(nodeId);
  const layoutChild = node?.components.layoutChild;
  if (!node || !layoutChild) return false;
  const parent = node.parentId ? graph.getNode(node.parentId) : null;
  if (parent && hasAutoLayout(parent)) return false;
  const { horizontal, vertical } = layoutChild.sizing;
  if (horizontal !== 'fill' && vertical !== 'fill') return false;
  graph.updateComponent(nodeId, 'layoutChild', {
    ...layoutChild,
    sizing: {
      horizontal: horizontal === 'fill' ? 'fixed' : horizontal,
      vertical: vertical === 'fill' ? 'fixed' : vertical,
    },
  });
  if (drawnSize) {
    graph.updateComponent(nodeId, 'transform', {
      ...(horizontal === 'fill' && { width: drawnSize.width }),
      ...(vertical === 'fill' && { height: drawnSize.height }),
    });
  }
  return true;
}
