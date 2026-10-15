import type { WebImportLayerNode } from '@repo/api-contracts';
import {
  concatAffine,
  mapAffinePoint,
  transformAffine,
  type Affine2D,
} from '@repo/engine/geometry';
export const countNodes = (node: WebImportLayerNode): number =>
  1 +
  (node.kind === 'frame'
    ? node.children.reduce((count, child) => count + countNodes(child), 0)
    : 0);

/** Keep visible paint and the actual ancestors of visible descendants; the viewport clips the result. */
export function pruneViewport(
  node: WebImportLayerNode,
  parent: Affine2D,
  width: number,
  height: number,
): WebImportLayerNode | null {
  const world = concatAffine(
    parent,
    transformAffine({ ...node.rect, rotation: node.rotation ?? 0 }),
  );
  const corners = [
    [0, 0],
    [node.rect.width, 0],
    [0, node.rect.height],
    [node.rect.width, node.rect.height],
  ].map(([x, y]) => mapAffinePoint(world, { x: x!, y: y! }));
  const padding = (node.effects ?? []).reduce(
    (value, effect) =>
      Math.max(
        value,
        effect.blur * 2 +
          ('spread' in effect
            ? Math.abs(effect.spread) +
              Math.max(Math.abs(effect.offset.x), Math.abs(effect.offset.y))
            : 0),
      ),
    0,
  );
  const visible =
    Math.max(...corners.map((p) => p.x)) + padding > 0 &&
    Math.min(...corners.map((p) => p.x)) - padding < width &&
    Math.max(...corners.map((p) => p.y)) + padding > 0 &&
    Math.min(...corners.map((p) => p.y)) - padding < height;
  if (node.kind !== 'frame') return visible ? node : null;
  if (!visible && node.clipsContent) return null;
  node.children = node.children.flatMap((child) => {
    const kept = pruneViewport(child, world, width, height);
    return kept ? [kept] : [];
  });
  return node.children.length || visible ? node : null;
}
