import type { SceneGraphLike } from '@repo/engine/scene';
import type { LeafSize } from '@repo/ai/experiments/alt-layouts';

/** Intrinsic content size of a leaf, in frame-local pixels. */
export interface LeafIntrinsic {
  w: number;
  h: number;
}

/**
 * Build the leaf-intrinsic measurer the AI layout resolver injects.
 *
 * Returns the node's committed transform size from the scene graph; a missing
 * node measures as `{ w: 0, h: 0 }`. This is the graph-backed implementation of
 * the `getLeafIntrinsic` callback `resolveLayoutTree` depends on — keeping the
 * resolver itself pure and stub-testable.
 *
 * NOTE (Task 1.8 seam): text leaves should re-measure their wrapped size here
 * (a text box that becomes narrower in a new layout grows taller). That lives
 * behind this same `(id, size)` signature — do NOT inline it elsewhere.
 */
export function makeLeafIntrinsic(
  graph: SceneGraphLike,
): (id: string, size: LeafSize) => LeafIntrinsic {
  // The returned measurer satisfies the wider `(id, size)` callback type even
  // though `size` is unused today — Task 1.8 (text re-measure) adds the second
  // param's use here. A narrower arrow is assignable to the wider type.
  return (id: string) => {
    const node = graph.getNode(id);
    if (!node) return { w: 0, h: 0 };
    const { width, height } = node.components.transform;
    return { w: width, h: height };
  };
}
