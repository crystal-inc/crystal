import { createCacheScope } from '@repo/shared';
import type { BaseNode, TransformComponent } from '../nodes';
import type { Affine2D } from './affine';

type AncestorProjector = (node: BaseNode) => Affine2D;
interface Entry {
  readonly input: TransformComponent;
  readonly matrix: Affine2D;
}

let activeProjector: AncestorProjector | undefined;

/** Internal synchronous context; never persists past its calculation. */
export function readAncestorAffineProjector(): AncestorProjector | undefined {
  return activeProjector;
}

export function withAncestorAffineScope<T>(
  project: (transform: TransformComponent) => Affine2D,
  calculate: () => T,
): T {
  const previous = activeProjector;
  const scope = createCacheScope();
  try {
    // Owned by one synchronous wrap calculation; only ancestors enter this
    // bounded cache. Every hit follows fresh reads and exact scalar comparison.
    // Finally releases all node keys, including after failure or reentrancy.
    const cache = scope.boundedMap<BaseNode, Entry>(256);
    activeProjector = (node) => {
      // Identical read boundary to nodeLocalAffine/transformAffine.
      const t = node.components.transform;
      const { x, y, width, height, rotation, skew, flipHorizontal } = t;
      const comparable =
        typeof x === 'number' &&
        typeof y === 'number' &&
        typeof width === 'number' &&
        typeof height === 'number' &&
        typeof rotation === 'number' &&
        (skew === undefined || typeof skew === 'number') &&
        (flipHorizontal === undefined || typeof flipHorizontal === 'boolean');
      if (comparable) {
        const previousEntry = cache.get(node);
        const before = previousEntry?.input;
        if (
          previousEntry !== undefined &&
          before !== undefined &&
          Object.is(before.x, x) &&
          Object.is(before.y, y) &&
          Object.is(before.width, width) &&
          Object.is(before.height, height) &&
          Object.is(before.rotation, rotation) &&
          Object.is(before.skew, skew) &&
          Object.is(before.flipHorizontal, flipHorizontal)
        )
          return previousEntry.matrix;
      }
      // Own captures retain original coercions/throws without rereading getters.
      const input = { x, y, width, height, rotation, skew, flipHorizontal };
      const matrix = project(input);
      if (comparable) cache.set(node, { input, matrix });
      return matrix;
    };
    return calculate();
  } finally {
    activeProjector = previous;
    scope.dispose();
  }
}
