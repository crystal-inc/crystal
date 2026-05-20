import type { BaseNode } from '../nodes/types';

export interface GroupLocalization {
  children: BaseNode[];
  transform: { x: number; y: number; width: number; height: number; rotation: number };
}

/**
 * Compute the bbox of a group's children (from each child's transform AABB),
 * then shift every child's `transform.x` / `transform.y` so coordinates are
 * relative to that bbox. Returns the shifted children and a transform whose
 * `(x, y, width, height)` places the group at its original position.
 *
 * Engine `frame` nodes need a meaningful transform AABB for selection /
 * hover / hit-testing — fresh-from-the-parser group frames carry
 * `transform: {0,0,0,0}`, which gives a degenerate AABB in the layers
 * panel. This helper closes that gap, mirroring `localizePath` but at the
 * container level.
 *
 * Rotation is treated as zero on each child — sufficient for SVG-imported
 * geometry where svgpath bakes rotation into vertex coords. If rotated
 * children ever flow through here the AABB will under-estimate.
 */
export function localizeGroup(children: BaseNode[]): GroupLocalization {
  if (children.length === 0) {
    return { children, transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const child of children) {
    const t = child.components.transform;
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x + t.width > maxX) maxX = t.x + t.width;
    if (t.y + t.height > maxY) maxY = t.y + t.height;
  }

  if (!Number.isFinite(minX)) {
    return { children, transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } };
  }

  const dx = minX;
  const dy = minY;
  const localized = children.map((c) => ({
    ...c,
    components: {
      ...c.components,
      transform: {
        ...c.components.transform,
        x: c.components.transform.x - dx,
        y: c.components.transform.y - dy,
      },
    },
  }));
  return {
    children: localized,
    transform: { x: dx, y: dy, width: maxX - dx, height: maxY - dy, rotation: 0 },
  };
}
