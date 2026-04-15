import { createNode, hasComponent, type SubPath } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths,
} from '@repo/engine/paths';
import { deepCloneSubtree } from '@repo/engine/scene';
import type { LayoutConfig } from '@repo/engine/layout';

import type { EngineContext } from '../core/EnginePlugin';

const DEFAULT_LAYOUT: LayoutConfig = {
  mode: 'vertical',
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
};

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

  // Track ComponentSets that may become empty after deletion
  const parentSetsToCheck = new Set<string>();
  const graph = context.state.getGraph();

  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (node?.parentId) {
      const parent = graph.getNode(node.parentId);
      if (parent && hasComponent(parent, 'componentSet')) {
        parentSetsToCheck.add(parent.id);
      }
    }
    for (const desc of graph.getDescendants(id)) {
      context.state.clearLock(desc.id);
    }
    context.state.clearLock(id);
    context.state.removeNode(id);
  }

  // Remove empty ComponentSets (no variants left)
  for (const setId of parentSetsToCheck) {
    const setNode = context.state.getGraph().getNode(setId);
    if (setNode && hasComponent(setNode, 'children')) {
      const remainingChildren = setNode.components.children.childrenIds.length;
      if (remainingChildren === 0) {
        context.state.removeNode(setId);
      }
    }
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

/** Paste nodes from internal clipboard. Variant → instance, ComponentSet → deep clone, others → deep clone. */
export function handlePaste(context: EngineContext): void {
  if (clipboardNodeIds.length === 0) return;
  const graph = context.state.getGraph();
  const newIds: string[] = [];

  for (const id of clipboardNodeIds) {
    const node = graph.getNode(id);
    if (!node) continue;

    // Variant (component inside a set) → create instance with this variant active
    if (hasComponent(node, 'component') && !hasComponent(node, 'componentSet')) {
      const parent = graph.getParent(node.id);
      if (parent && hasComponent(parent, 'componentSet')) {
        const t = parent.components.transform;
        context.state.createInstance(parent.id, { x: t.x + 20, y: t.y + 20 }, node.id);
        continue;
      }
    }

    // ComponentSet or regular node → deep clone
    const clones = deepCloneSubtree(graph, id);
    if (clones.length === 0) continue;

    clones[0]!.components.transform = {
      ...clones[0]!.components.transform,
      x: clones[0]!.components.transform.x + 20,
      y: clones[0]!.components.transform.y + 20,
    };

    const parentId = node.parentId;
    context.state.addNode(clones[0]!, parentId);
    newIds.push(clones[0]!.id);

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

/** Toggle auto-layout on a selected frame. */
export function handleToggleAutoLayout(context: EngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size !== 1) return;

  const graph = context.state.getGraph();
  const nodeId = [...selectedIds][0]!;
  const node = graph.getNode(nodeId);
  if (!node || node.type !== 'frame') return;

  const children = node.components.children;
  if (!children) return;

  if (children.layout) {
    // Remove auto-layout + clean up layoutChild on children
    context.state.updateComponent(nodeId, 'children', { layout: null });
    for (const childId of children.childrenIds) {
      const child = graph.getNode(childId);
      if (child?.components.layoutChild) {
        context.state.removeComponent(childId, 'layoutChild');
      }
    }
  } else {
    // Add auto-layout with defaults
    context.state.updateComponent(nodeId, 'children', { layout: DEFAULT_LAYOUT });
  }
}
