import {
  concatAffine,
  IDENTITY_AFFINE,
  mapAffineBoxBounds,
  nodeLocalAffine,
  type Affine2D,
} from '../geometry/affine';
import { getNodeStrokeOutset, unionBounds } from '../geometry/bounds';
import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';

const childrenOf = (node: BaseNode): readonly BaseNode[] =>
  (node as { _children?: BaseNode[] })._children ?? [];

const paintsFill = (node: BaseNode): boolean =>
  hasComponent(node, 'fills') &&
  node.components.fills.fills.some((fill) => fill.visible !== false);

/**
 * What a parsed SVG's layers paint, in the coordinates `layers` are placed in:
 * the union of every drawn layer's box, mapped through its full affine (a
 * turned layer counts by its turned corners) and widened by its stroke reach.
 * A layer with children (a group, a nested `<svg>`) draws only through them,
 * unless it paints a fill of its own. Hidden layers draw nothing.
 */
export function drawnBounds(layers: readonly BaseNode[]): Bounds | null {
  const boxes: Bounds[] = [];
  const visit = (node: BaseNode, parent: Affine2D): void => {
    if (node.components.appearance.visible === false) return;
    const affine = concatAffine(parent, nodeLocalAffine(node));
    const children = childrenOf(node);
    if (children.length === 0 || paintsFill(node)) {
      const { width, height } = node.components.transform;
      const box = mapAffineBoxBounds(affine, width, height);
      const reach = getNodeStrokeOutset(node);
      if (box)
        boxes.push({
          x: box.x - reach,
          y: box.y - reach,
          width: box.width + reach * 2,
          height: box.height + reach * 2,
        });
    }
    for (const child of children) visit(child, affine);
  };
  for (const layer of layers) visit(layer, IDENTITY_AFFINE);
  return unionBounds(boxes);
}
