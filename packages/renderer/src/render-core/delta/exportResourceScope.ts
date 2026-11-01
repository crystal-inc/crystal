import {
  boundsIntersectQuad,
  getEffectPadding,
  getNodeRotatedVisualBounds,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/** Conservative crop demand: retain entire roots whose paint may reach the crop. */
export function regionExportRoots(
  graph: SceneGraphLike,
  crop: Bounds,
): readonly string[] {
  const corners: [Point, Point, Point, Point] = [
    { x: crop.x, y: crop.y },
    { x: crop.x + crop.width, y: crop.y },
    { x: crop.x + crop.width, y: crop.y + crop.height },
    { x: crop.x, y: crop.y + crop.height },
  ];
  const intersects = (root: string): boolean => {
    const pending = [{ id: root, inheritedPadding: 0 }];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const { id, inheritedPadding } = pending.pop()!;
      if (visited.has(id)) return true;
      visited.add(id);
      const node = graph.getNode(id);
      if (!node) continue;
      // Instance sources can paint outside their effective root box. Without a
      // proven occurrence envelope, retain their resources rather than cull ink.
      if (hasComponent(node, 'instance')) return true;
      const visual = getNodeRotatedVisualBounds(graph, id);
      const bounds = {
        x: visual.x - inheritedPadding,
        y: visual.y - inheritedPadding,
        width: visual.width + inheritedPadding * 2,
        height: visual.height + inheritedPadding * 2,
      };
      if (
        !Object.values(bounds).every(Number.isFinite) ||
        boundsIntersectQuad(bounds, corners)
      )
        return true;
      // Deliberately keep unclipped descendant overflow and ancestor effects;
      // crop admission must not need an exact copy of renderer visibility rules.
      const padding = inheritedPadding + getEffectPadding(node);
      for (const child of graph.getChildIds(id))
        pending.push({ id: child, inheritedPadding: padding });
    }
    return false;
  };
  if (!Object.values(crop).every(Number.isFinite))
    return [...graph.getRootIds()];
  return graph.getRootIds().filter(intersects);
}
