import type { TransformComponent } from '../nodes/types';
import { fmt } from './format';

/**
 * A node's LOCAL transform (relative to its parent) as an SVG `transform`
 * attribute value, or `null` when it's the identity. Groups nest, so composing
 * local transforms down the hierarchy yields each node's world-relative
 * placement — the same composition `getWorldTransform` performs, so an exported
 * SVG and the engine agree on where a node sits however its ancestors are
 * rotated.
 *
 * Order: `translate` (position) → `rotate` about the node's own center →
 * horizontal flip about the center. Rotation uses the node's center as pivot so
 * the box spins in place (matches how the renderer rotates a node).
 */
export function nodeTransformAttr(t: TransformComponent, precision = 3): string | null {
  const parts: string[] = [];
  if (t.x !== 0 || t.y !== 0) {
    parts.push(`translate(${fmt(t.x, precision)} ${fmt(t.y, precision)})`);
  }
  if (t.rotation !== 0) {
    const cx = t.width / 2;
    const cy = t.height / 2;
    parts.push(`rotate(${fmt(t.rotation, precision)} ${fmt(cx, precision)} ${fmt(cy, precision)})`);
  }
  if (t.flipHorizontal) {
    // Reflect across the vertical axis, in place: shift right by width then mirror x.
    parts.push(`translate(${fmt(t.width, precision)} 0) scale(-1 1)`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}
