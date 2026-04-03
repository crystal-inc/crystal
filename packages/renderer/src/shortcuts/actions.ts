import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths,
} from '@repo/engine/paths';
import type { SubPath } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';

import type { EngineContext } from '../core/EnginePlugin';

// Module-level clipboard buffer for node copy/paste
let clipboardNodeIds: string[] = [];

/** Enter text editing mode on selected text node. */
export function handleEnterEditing(context: EngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size !== 1) return;
  const nodeId = selectedIds.values().next().value as string;
  const node = context.state.getGraph().getNode(nodeId);
  if (node?.type === 'text' && context.textEditing) {
    context.textEditing.enterEditing(nodeId);
  }
}

/** Remove all selected nodes and their descendants. */
export function handleDelete(context: EngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size === 0) return;
  for (const id of selectedIds) {
    const graph = context.state.getGraph();
    for (const desc of graph.getDescendants(id)) {
      context.state.clearLock(desc.id);
    }
    context.state.clearLock(id);
    context.state.removeNode(id);
  }
  context.state.clearSelection();
}

/** Boolean operation on selected paths: union (u), subtract (s), intersect (i), exclude (e). */
export function handleBooleanOp(context: EngineContext, key: string): void {
  const op = key as 'u' | 's' | 'i' | 'e';
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size < 2) return;

  const { nodes } = context.state.getScene();
  const allSubPaths: SubPath[] = [];
  const ids = [...selectedIds];

  for (const id of ids) {
    const node = nodes.get(id);
    if (node) allSubPaths.push(...nodeToSubPaths(node));
  }
  if (allSubPaths.length < 2) return;

  let result: SubPath[];
  switch (op) {
    case 'u': result = booleanUnion(allSubPaths); break;
    case 's': result = booleanSubtract(allSubPaths[0]!, allSubPaths[1]!); break;
    case 'i': result = booleanIntersect(allSubPaths); break;
    case 'e': result = booleanExclude(allSubPaths); break;
  }
  if (result.length === 0) return;

  const bounds = computeSubPathsBounds(result);
  normalizeSubPaths(result, bounds);

  const newNode = createNode('path', {
    x: bounds.minX, y: bounds.minY,
    width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY,
  });
  context.state.addNode(newNode);
  context.state.updateComponent(newNode.id, 'path', { subPaths: result, fillRule: 'evenodd' });
  for (const id of ids) context.state.removeNode(id);
  context.state.select([newNode.id]);
}

/** Copy selected node IDs to internal clipboard. */
export function handleCopy(context: EngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size === 0) return;
  clipboardNodeIds = [...selectedIds];
}

/** Paste nodes from internal clipboard. Components create instances, others are cloned. */
export function handlePaste(context: EngineContext): void {
  if (clipboardNodeIds.length === 0) return;
  const graph = context.state.getGraph();
  const newIds: string[] = [];

  for (const id of clipboardNodeIds) {
    const node = graph.getNode(id);
    if (!node) continue;

    // Component → create instance
    if (hasComponent(node, 'component')) {
      const parent = graph.getParent(node.id);
      if (parent && hasComponent(parent, 'componentSet')) {
        const t = node.components.transform;
        context.state.createInstance(parent.id, { x: t.x + 20, y: t.y + 20 });
        continue;
      }
    }

    // Regular node → deep clone
    const clones = deepCloneSubtree(graph, id);
    if (clones.length === 0) continue;

    // Offset the clone slightly so it's visible
    clones[0]!.components.transform = {
      ...clones[0]!.components.transform,
      x: clones[0]!.components.transform.x + 20,
      y: clones[0]!.components.transform.y + 20,
    };

    // Add root clone at same parent level
    const originalNode = graph.getNode(id);
    const parentId = originalNode?.parentId ?? null;
    context.state.addNode(clones[0]!, parentId);
    newIds.push(clones[0]!.id);

    // Add descendant clones
    for (let i = 1; i < clones.length; i++) {
      context.state.addNode(clones[i]!, clones[i]!.parentId);
    }
  }

  if (newIds.length > 0) {
    context.state.select(newIds);
  }
}

/** Convert selected shape to a path node. */
export function handleFlatten(context: EngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size !== 1) return;

  const nodeId = [...selectedIds][0]!;
  const node = context.state.getScene().nodes.get(nodeId);
  if (!node || hasComponent(node, 'path')) return;

  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return;

  const t = node.components.transform;
  const newNode = createNode('path', { x: t.x, y: t.y, width: t.width, height: t.height });
  context.state.addNode(newNode);
  context.state.updateComponent(newNode.id, 'path', { subPaths, fillRule: 'nonzero' });
  context.state.removeNode(nodeId);
  context.state.select([newNode.id]);
}
