import type { BaseNode } from '../nodes/types';
import { cloneNode } from '../nodes/clone';
import { generateId } from '@repo/shared';

/**
 * Deep-clone a parser-emitted subtree (a `BaseNode` carrying a transient
 * `_children: BaseNode[]` field) with fresh ids at every level.
 *
 * Why this exists: parser output is held in caller state (e.g.
 * `pendingDrop.payload.tree` in `EditorImagePlacer`) and may be passed
 * to `insertAtWorldPoint` more than once — a quick double-click on the
 * placement overlay, a retry path, the AI bridge re-running an
 * operation. Without cloning, the second insert tries to `graph.addNode`
 * children whose ids are already present in the graph; `SceneGraph.addNode`
 * throws in dev and silently drops in prod. Cloning per-insert
 * eliminates the entire class of duplicate-id bugs at one chokepoint.
 *
 * `parentId` is set on the cloned root; the recursive call threads the
 * cloned parent's id down so child pointers stay correct.
 */
export function cloneTransientSubtree(
  node: BaseNode,
  parentId: string | null = null,
): BaseNode {
  const cloned = cloneNode(node, 'independent');
  cloned.id = generateId();
  cloned.parentId = parentId;

  const transient = (node as { _children?: BaseNode[] })._children;
  if (transient && transient.length > 0) {
    (cloned as { _children?: BaseNode[] })._children = transient.map((c) =>
      cloneTransientSubtree(c, cloned.id),
    );
  }

  return cloned;
}
