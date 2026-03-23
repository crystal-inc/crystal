import type { SceneNode } from '@/types/nodes';

export function hitTestTree(
  id: string,
  worldX: number,
  worldY: number,
  nodes: Map<string, SceneNode>,
  parentWorldX = 0,
  parentWorldY = 0,
): string | null {
  const node = nodes.get(id);
  if (!node || !node.visible) return null;

  const nodeWorldX = parentWorldX + node.x;
  const nodeWorldY = parentWorldY + node.y;

  for (const childId of [...node.childrenIds].reverse()) {
    const hit = hitTestTree(childId, worldX, worldY, nodes, nodeWorldX, nodeWorldY);
    if (hit) return hit;
  }

  const hits =
    worldX >= nodeWorldX &&
    worldX <= nodeWorldX + node.width &&
    worldY >= nodeWorldY &&
    worldY <= nodeWorldY + node.height;

  return hits ? id : null;
}
