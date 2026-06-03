import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import type { LeafSize } from '@repo/ai/experiments/alt-layouts';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';

/** Intrinsic content size of a leaf, in frame-local pixels. */
export interface LeafIntrinsic {
  w: number;
  h: number;
}

// Auto-width intrinsic measure: size-to-content on the inline axis, no wrap,
// no truncation. A large box means nothing the layout pass would wrap/clip
// against can ever kick in — so the result reports the text's true content
// extent, and a wider font (e.g. Inter) GROWS the box instead of clipping.
const HUGE_BOX = 1e6;

/**
 * Build the leaf-intrinsic measurer the AI layout resolver injects.
 *
 * For a `hug` TEXT leaf, re-measures the node through the real text layout
 * pipeline (`layoutTextDoc` in auto-width mode) so a wider font grows the box
 * to its content extent instead of clipping at the committed transform size.
 * Every other case — non-text leaves, `fixed`/`fill` text, or text with no doc
 * fragment — returns the committed transform size; a missing node measures as
 * `{ w: 0, h: 0 }`. This is the graph-backed implementation of the
 * `getLeafIntrinsic` callback `resolveLayoutTree` depends on — keeping the
 * resolver itself pure and stub-testable.
 *
 * Rationale for restricting the re-measure to `hug`: `fill` leaves are
 * stretched by the engine in the place pass, so their intrinsic only seeds the
 * measure — the transform size is fine there; only `hug` text needs the
 * grow-to-content measure.
 */
export function makeLeafIntrinsic(
  graph: SceneGraphLike,
): (id: string, size: LeafSize) => LeafIntrinsic {
  return (id: string, size: LeafSize) => {
    const node = graph.getNode(id);
    if (!node) return { w: 0, h: 0 };

    if (size === 'hug' && hasComponent(node, 'text')) {
      const result = layoutTextDoc(node.components.text.doc, {
        boxWidth: HUGE_BOX,
        boxHeight: HUGE_BOX,
        autoResize: 'auto-width',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
      });
      return { w: result.inlineSize, h: result.blockSize };
    }

    const { width, height } = node.components.transform;
    return { w: width, h: height };
  };
}
