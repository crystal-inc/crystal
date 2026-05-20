import type { BaseNode } from '../nodes/types';

/**
 * Recursively re-localize a frame node and its descendants so each frame's
 * `transform` AABB tightly encloses its children's geometry, and the
 * children are positioned in coordinates local to that AABB.
 *
 * Used as the final pass in `parseSvg` after the deferred `<text>` resolution
 * step: walker.ts emits `<g>` frames with `transform: {0,0,0,0}` and children
 * in the parent's coord space, parseSvg sets the resolved text outlines on
 * placeholder frames, then this pass walks the tree bottom-up and computes
 * each frame's tight bbox. Going bottom-up matters — a group containing a
 * `<text>` placeholder only learns the placeholder's real size after the
 * placeholder itself has been relocalized.
 *
 * Skips the root SVG frame — it stays at its declared `width`/`height`,
 * even if content occupies only part of the frame (Figma-style import
 * semantics). Callers should invoke `relocalizeFrame` on each direct child
 * of the root, not on the root itself.
 *
 * No-op for non-frame nodes (e.g. path leaves are already localized at
 * parse time via `localizePath`).
 */
export function relocalizeFrame(frame: BaseNode): void {
  const children = (frame as { _children?: BaseNode[] })._children;
  if (!children || children.length === 0) return;

  // Bottom-up: descendants first.
  for (const child of children) relocalizeFrame(child);

  if (frame.type !== 'frame') return;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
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
