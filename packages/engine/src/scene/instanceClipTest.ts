import type { Point } from '../geometry';
import type { ResolvedClipLink } from './resolvedInstanceTree';
import { nodeClipContainsPoint } from './shapeHit';

/**
 * Whether the point survives every clip on the way down to this layer.
 *
 * A clip is the ancestor's stroke-free fill contour in its own local space, so
 * rounded and smoothed corners agree with what render-core masks away.
 */
export function createInstanceClipTest(worldPoint: Point) {
  const results = new Map<ResolvedClipLink, boolean>();
  const pending: ResolvedClipLink[] = [];
  return (chain: ResolvedClipLink): boolean => {
    let current: ResolvedClipLink | null = chain;
    let inside = true;
    while (current !== null) {
      const known = results.get(current);
      if (known !== undefined) {
        inside = known;
        break;
      }
      pending.push(current);
      current = current.parent;
    }
    // Evaluate outer clips first. A rejected ancestor rejects all the remaining
    // links without measuring their contours, including across sibling layers.
    while (pending.length) {
      const link = pending.pop()!;
      if (inside) {
        const { node, worldAffine } = link.clip;
        inside = nodeClipContainsPoint(node, worldAffine, worldPoint);
      }
      results.set(link, inside);
    }
    return inside;
  };
}
