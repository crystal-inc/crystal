import { hasComponent, getParentingConfig } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { getWorldTransform } from '@repo/engine/geometry';
import { absorbOverlappingNodes } from '@repo/engine/operations';
import type { EngineContext } from '../../../core/EnginePlugin';

/**
 * Duplicate a single node for alt+drag.
 * Variant (component inside set) → creates an instance.
 * ComponentSet or regular nodes → deep clone.
 * Returns the new node ID, or null if duplication was not possible.
 */
function duplicateForDrag(context: EngineContext, nodeId: string): string | null {
  const graph = context.state.getGraph();
  const node = graph.getNode(nodeId);
  if (!node) return null;

  // Variant (component inside a set) → create instance with this variant active
  if (hasComponent(node, 'component') && !hasComponent(node, 'componentSet')) {
    const parent = graph.getParent(nodeId);
    if (parent && hasComponent(parent, 'componentSet')) {
      const worldPos = getWorldTransform(graph, nodeId);
      return context.state.createInstance(parent.id, { x: worldPos.x, y: worldPos.y }, nodeId);
    }
  }

  // ComponentSet or regular node → deep clone
  const clones = deepCloneSubtree(graph, nodeId);
  if (clones.length === 0) return null;

  const parentId = node.parentId;
  context.state.addNode(clones[0]!, parentId);
  for (let i = 1; i < clones.length; i++) {
    context.state.addNode(clones[i]!, clones[i]!.parentId);
  }

  // If the cloned top-level node absorbs siblings on place (e.g. a section),
  // sweep its new siblings so nearby nodes are pulled in.
  const clone = graph.getNode(clones[0]!.id);
  if (clone && getParentingConfig(clone).absorbsSiblingsOnPlace) {
    absorbOverlappingNodes(graph, clone.id);
  }

  return clones[0]!.id;
}

/**
 * Duplicate multiple nodes for multi-selection alt+drag.
 * Each node is duplicated via `duplicateForDrag` (variant → instance,
 * regular → deep clone). After all duplications, the NEW copies are
 * selected together so `MultiSelectDrag` picks them up.
 *
 * Returns the new ID corresponding to `primaryId`, or null if nothing
 * was duplicated.
 */
export function duplicateAllForDrag(
  context: EngineContext,
  nodeIds: string[],
  primaryId: string,
): string | null {
  const oldToNew = new Map<string, string>();

  for (const id of nodeIds) {
    const newId = duplicateForDrag(context, id);
    if (newId) oldToNew.set(id, newId);
  }

  if (oldToNew.size === 0) return null;

  // Select all new copies — overrides any intermediate selection
  // set by individual duplicateForDrag / createInstance calls.
  context.state.select([...oldToNew.values()]);

  return oldToNew.get(primaryId) ?? [...oldToNew.values()][0] ?? null;
}
