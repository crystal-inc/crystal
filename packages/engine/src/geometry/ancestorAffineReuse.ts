import { createCacheScope } from '@repo/shared';
import type { BaseNode, TransformComponent } from '../nodes';
import type { Affine2D } from './affine';

type AncestorProjector = (node: BaseNode) => Affine2D;
interface Entry {
  readonly input: TransformComponent;
  readonly matrix: Affine2D;
}

function sameInput(
  before: TransformComponent,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  skew: number | undefined,
  flipHorizontal: boolean | undefined,
): boolean {
  return (
    Object.is(before.x, x) &&
    Object.is(before.y, y) &&
    Object.is(before.width, width) &&
    Object.is(before.height, height) &&
    Object.is(before.rotation, rotation) &&
    Object.is(before.skew, skew) &&
    Object.is(before.flipHorizontal, flipHorizontal)
  );
}

let activeProjector: AncestorProjector | undefined;

/** Internal synchronous context; never persists past its calculation. */
export function readAncestorAffineProjector(): AncestorProjector | undefined {
  return activeProjector;
}

export function withAncestorAffineScope<T>(
  project: (transform: TransformComponent) => Affine2D,
  calculate: () => T,
  // Only a pure projector of these captured fields may reuse across node keys.
  reuseCapturedValues = false,
): T {
  const previous = activeProjector;
  const scope = createCacheScope();
  try {
    // Owned by one synchronous geometry calculation; only ancestors enter this
    // bounded cache. Every hit follows fresh reads and exact scalar comparison.
    // Finally releases all node keys, including after failure or reentrancy.
    // A 500-level source and its copy must fit together; a smaller ceiling
    // evicts every ancestor on each walk through that hierarchy.
    const cache = scope.boundedMap<BaseNode, Entry>(1024);
    const last = reuseCapturedValues
      ? scope.slot<Entry | undefined>(undefined)
      : undefined;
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
        const lastEntry = last?.current;
        if (
          lastEntry !== undefined &&
          sameInput(
            lastEntry.input,
            x,
            y,
            width,
            height,
            rotation,
            skew,
            flipHorizontal,
          )
        )
          return lastEntry.matrix;
        const previousEntry = cache.get(node);
        if (
          previousEntry !== undefined &&
          sameInput(
            previousEntry.input,
            x,
            y,
            width,
            height,
            rotation,
            skew,
            flipHorizontal,
          )
        ) {
          if (last) last.current = previousEntry;
          return previousEntry.matrix;
        }
      }
      // Own captures retain original coercions/throws without rereading getters.
      const input = { x, y, width, height, rotation, skew, flipHorizontal };
      const matrix = project(input);
      if (comparable) {
        const entry = { input, matrix };
        cache.set(node, entry);
        if (last) last.current = entry;
      }
      return matrix;
    };
    return calculate();
  } finally {
    activeProjector = previous;
    scope.dispose();
  }
}
