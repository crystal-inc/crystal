import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths,
} from '@repo/engine/paths';
import type { SubPath } from '@repo/engine/nodes';

import type { EngineContext } from '../core/EnginePlugin';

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
