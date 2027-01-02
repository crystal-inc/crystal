/**
 * A boolean's shape worked out from the layers it combines, for a source that
 * leaves out the flattened result (Figma's clipboard).
 */
import { concatAffine, nodeLocalAffine } from '@repo/engine/geometry';
import type { BaseNode, PathComponent } from '@repo/engine/nodes';
import {
  combineShapes,
  nodeToSubPaths,
  transformSubPath,
} from '@repo/engine/paths';
import type { VectorPath } from './convertPath';

type Operation = Parameters<typeof combineShapes>[1];
const OPERATIONS: Readonly<Record<string, Operation | undefined>> = {
  SUBTRACT: 'subtract',
  INTERSECT: 'intersect',
  XOR: 'exclude',
};

export function combinedShape(
  operation: string | undefined,
  /** Each combined layer with everything in it, converted. */
  layers: readonly (readonly BaseNode[])[],
  /** Called for each layer that has no area to combine: a text, an open line. */
  onLeftOut: () => void,
): VectorPath {
  const path = combineShapes(
    layers.map((nodes) => enclosedBy(nodes, onLeftOut)),
    OPERATIONS[operation ?? ''] ?? 'union',
  );
  return {
    path,
    geometrySource: path.subPaths.length > 0 ? 'fill' : 'none',
    fitsLayer: true,
  };
}

/** The one shape a converted subtree encloses, where its root's parent has it. */
function enclosedBy(
  nodes: readonly BaseNode[],
  onLeftOut: () => void,
): PathComponent {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const shapes = nodes.flatMap((node): PathComponent[] => {
    if (node.components.children || !node.components.appearance.visible)
      return [];
    let place = nodeLocalAffine(node);
    let parent = byId.get(node.parentId ?? '');
    for (; parent; parent = byId.get(parent.parentId ?? '')) {
      if (!parent.components.appearance.visible) return [];
      place = concatAffine(nodeLocalAffine(parent), place);
    }
    const subPaths = nodeToSubPaths(node)
      .filter(({ closed }) => closed)
      .map((subPath) => transformSubPath(subPath, place));
    const fillRule = node.components.path?.fillRule ?? 'nonzero';
    if (subPaths.length > 0) return [{ subPaths, fillRule }];
    onLeftOut();
    return [];
  });
  return combineShapes(shapes, 'union');
}
