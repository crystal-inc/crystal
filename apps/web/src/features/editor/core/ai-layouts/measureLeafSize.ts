import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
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
 * Build the leaf-intrinsic measurer the Yoga layout resolver injects.
 *
 * For a TEXT leaf, re-measures the node through the real text layout pipeline
 * (`layoutTextDoc` in auto-width mode) so a wider font grows the box to its
 * content extent instead of clipping at the committed transform size. Every
 * other case — non-text leaves, or text with no doc fragment — returns the
 * committed transform size; a missing node measures as `{ w: 0, h: 0 }`. This
 * is the graph-backed implementation of the `getLeafIntrinsic` callback
 * `resolveFlexTree` depends on — keeping the resolver itself pure and
 * stub-testable.
 *
 * Yoga sizes each leaf from this intrinsic plus the flex tree (grow/shrink/
 * align:stretch), so there is no per-leaf hug/fill/fixed mode any more: every
 * text leaf gets the grow-to-content measure and Yoga decides the rest.
 */
export function makeLeafIntrinsic(
  graph: SceneGraphLike,
): (dataId: string) => LeafIntrinsic {
  return (dataId: string) => {
    const node = graph.getNode(dataId);
    if (!node) return { w: 0, h: 0 };

    if (hasComponent(node, 'text')) {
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
