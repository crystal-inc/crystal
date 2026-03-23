import { useSceneStore } from '@/store/scene';
import { getParentWorldOffset } from '@/utils/bounds';
import type { SceneNode } from '@/types/nodes';

// Returns the deepest frame whose bounds contain the given world-space point.
// Traverses with accumulated parent offsets so nested frames work correctly.
function findFrameAtPoint(worldX: number, worldY: number): string | null {
  const { nodes, rootIds } = useSceneStore.getState();

  const search = (id: string, offsetX: number, offsetY: number): string | null => {
    const n = nodes.get(id);
    if (!n || !n.visible) return null;

    const nx = offsetX + n.x;
    const ny = offsetY + n.y;

    for (const childId of [...n.childrenIds].reverse()) {
      const hit = search(childId, nx, ny);
      if (hit) return hit;
    }

    if (n.type !== 'frame') return null;
    if (worldX >= nx && worldX <= nx + n.width && worldY >= ny && worldY <= ny + n.height) return id;
    return null;
  };

  for (const rootId of [...rootIds].reverse()) {
    const hit = search(rootId, 0, 0);
    if (hit) return hit;
  }
  return null;
}

// Inserts a newly created node into the correct place in the hierarchy.
// Uses the draw start point to determine parent frame — if the user started
// drawing inside a frame, the node belongs there regardless of final size.
// Always appends to end (push) = top of layer list = highest z-order.
export function insertNode(node: SceneNode, startX: number, startY: number): void {
  const state = useSceneStore.getState();
  const parentId = findFrameAtPoint(startX, startY);

  if (parentId) {
    const offset = getParentWorldOffset(state.nodes, parentId);
    state.addNode({ ...node, x: node.x - offset.x, y: node.y - offset.y }, parentId);
  } else {
    state.addNode(node);
  }
}
