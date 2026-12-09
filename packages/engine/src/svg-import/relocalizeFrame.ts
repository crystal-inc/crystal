import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';

/**
 * Recursively re-localize a container node and its descendants so each
 * container's `transform` AABB tightly encloses its children's geometry, and
 * the children are positioned in coordinates local to that AABB.
 *
 * Used as the final pass in `parseSvg` after the deferred `<text>` resolution
 * step: walker.ts emits `<g>` groups with `transform: {0,0,0,0}` and children
 * in the parent's coord space, parseSvg sets the resolved text outlines on
 * placeholders, then this pass walks the tree bottom-up and computes each
 * container's tight bbox (a group auto-fits to its children). Going bottom-up
 * matters — a group containing a late-resolved child only learns that child's
 * real size after the child itself has been relocalized.
 *
 * Skips the root SVG frame — it stays at its declared `width`/`height`, even
 * if content occupies only part of the frame (standard import semantics).
 * Callers should invoke `relocalizeFrame` on each direct child of the root,
 * not on the root itself.
 *
 * The union-fit applies to any container (a node carrying a `children`
 * component — frame or group). No-op for leaf nodes (e.g. paths are already
 * localized at parse time via `localizePath`).
 */
export function relocalizeFrame(frame: BaseNode): void {
  const children = (frame as { _children?: BaseNode[] })._children;
  if (!children || children.length === 0) return;

  // Bottom-up: descendants first.
  for (const child of children) relocalizeFrame(child);

  if (!hasComponent(frame, 'children')) return;

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const c of children) {
    const ct = c.components.transform;
    minX = Math.min(minX, ct.x);
    minY = Math.min(minY, ct.y);
    maxX = Math.max(maxX, ct.x + ct.width);
    maxY = Math.max(maxY, ct.y + ct.height);
  }
  if (!Number.isFinite(minX)) return;

  // Already perfectly localized — leave alone.
  const t = frame.components.transform;
  if (minX === 0 && minY === 0 && maxX === t.width && maxY === t.height) return;

  // Absorb the offset into the outer transform; shift children to local
  // (0,0)-anchored coords. The net absolute position of every descendant
  // vertex is unchanged.
  frame.components.transform = {
    ...t,
    x: t.x + minX,
    y: t.y + minY,
    width: maxX - minX,
    height: maxY - minY,
  };
  for (const c of children) {
    const ct = c.components.transform;
    c.components.transform = { ...ct, x: ct.x - minX, y: ct.y - minY };
  }
}
