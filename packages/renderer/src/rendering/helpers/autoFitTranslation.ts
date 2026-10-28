import {
  mapAffineVector,
  transformAffine,
  type Point,
} from '@repo/engine/geometry';
import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import { projectAutoFitContainer } from './autoFit';

export interface AutoFitTranslation {
  readonly childId: string;
  readonly node: BaseNode;
  /** The already-normalized child position in its source parent's coordinates. */
  project(target: Point): TransformComponent;
}

/** A settled single-child fit translates rigidly with its child. Prepared
 * against one immutable source view; the gesture owns its invalidation. */
export function prepareAutoFitTranslation(
  node: BaseNode,
  children: readonly BaseNode[],
): AutoFitTranslation | null {
  if (children.length !== 1) return null;
  const fit = projectAutoFitContainer(node, children);
  if (
    !fit ||
    fit.transform !== node.components.transform ||
    fit.childOffset.x !== 0 ||
    fit.childOffset.y !== 0
  )
    return null;
  const child = children[0]!;
  const start = child.components.transform;
  const transform = node.components.transform;
  const affine = transformAffine(transform);
  return {
    childId: child.id,
    node,
    project(target) {
      const delta = mapAffineVector(affine, {
        x: target.x - start.x,
        y: target.y - start.y,
      });
      return {
        ...transform,
        x: transform.x + delta.x,
        y: transform.y + delta.y,
      };
    },
  };
}
