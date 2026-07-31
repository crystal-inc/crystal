import { createNode, hasComponent, isTextEditable, type SubPath } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths,
} from '@repo/engine/paths';
import { deepCloneSubtree } from '@repo/engine/scene';
import { maybeAbsorbAfterPlace, maybeCleanupNode } from '@repo/engine/operations';

import type { SharedEngineContext } from '../core/EnginePlugin';

/**
 * In-memory clipboard for canvas-node copy. The system clipboard is
 * actively cleared on canvas copy (see `ClipboardHandler.onCopy`), so it
 * can't carry our node IDs — we keep them here. Paste falls back to this
 * buffer whenever the OS clipboard has no usable external content.
 *
 * TODO(text-node): once canvas text nodes ship, copying one writes its
 * text content to the OS clipboard (text/plain) so external apps can
 * paste it. Multi-element copy + SVG export to text/html is also a
 * future step. Until then, copying canvas elements means
 * "internal-only" — pasting into another app gets nothing useful.
 */
let internalClipboard: string[] = [];

export function setInternalClipboard(ids: readonly string[]): void {
  internalClipboard = [...ids];
}

export function getInternalClipboard(): readonly string[] {
  return internalClipboard;
}

/** Enter text editing mode on selected text node. */
export function handleEnterEditing(context: SharedEngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size !== 1) return;
  const nodeId = selectedIds.values().next().value as string;
  const node = context.state.getGraph().getNode(nodeId);
  if (isTextEditable(node) && context.textEditing) {
    context.textEditing.enterEditing(nodeId);
  }
}

/** Remove all selected nodes and their descendants. */
export function handleDelete(context: SharedEngineContext): void {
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
    const graph = context.state.getGraph();
    const setNode = graph.getNode(setId);
    if (setNode && hasComponent(setNode, 'children')) {
      if (graph.getChildIds(setId).length === 0) {
        context.state.removeNode(setId);
      }
    }
  }

  context.state.clearSelection();
}

/** Boolean operation on selected paths: union (u), subtract (s), intersect (i), exclude (e). */
export function handleBooleanOp(context: SharedEngineContext, key: string): void {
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
    transform: {
      x: bounds.minX,
      y: bounds.minY,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
      rotation: 0,
    },
  });
  context.state.addNode(newNode);
  context.state.updateComponent(newNode.id, 'path', { subPaths: result, fillRule: 'evenodd' });
  for (const id of ids) context.state.removeNode(id);
  context.state.select([newNode.id]);
}

/**
 * Place clones of the given source nodes in the graph — the "internal
 * paste" half of Cmd+V (the other half is external content like SVG
 * markup / images, handled by `ClipboardHandler.onPaste`).
 *
 * Variant → instance, ComponentSet → deep clone, others → deep clone.
 * Each clone is offset by (+20, +20) from its source. Returns the ids
 * of the new top-level nodes so the caller can update selection.
 *
 * Lives here (not inline in `ClipboardHandler`) because it leans on
 * engine APIs (`deepCloneSubtree`, `hasComponent`, `maybeAbsorbAfterPlace`,
 * `createInstance`) that the interaction layer otherwise stays clear of.
 */
export function pasteNodeIds(context: SharedEngineContext, nodeIds: readonly string[]): string[] {
  if (nodeIds.length === 0) return [];
  const graph = context.state.getGraph();
  const newIds: string[] = [];
  // Track every clone id created in this paste — roots AND descendants —
  // so the cleanup pass at the end can sweep degenerate child clones too,
  // not just the top-level roots. Without this, an empty text node nested
  // inside a pasted frame would persist past the paste action.
  const allCloneIds: string[] = [];

  for (const id of nodeIds) {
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
    allCloneIds.push(clones[0]!.id);
    maybeAbsorbAfterPlace(context.state.getGraph(), clones[0]!.id);

    for (let i = 1; i < clones.length; i++) {
      context.state.addNode(clones[i]!, clones[i]!.parentId);
      allCloneIds.push(clones[i]!.id);
    }
  }

  // Cleanup any degenerate clone (empty text doc, zero-size shape) — applied
  // across the FULL clone set, not just the paste roots. `maybeCleanupNode`
  // no-ops on ids that have already disappeared (a removeNode call upstream
  // is recursive), so the order here doesn't matter — the descendants-of-
  // already-removed-parents case folds into a free no-op.
  const updatedGraph = context.state.getGraph();
  for (const id of allCloneIds) {
    maybeCleanupNode(updatedGraph, id);
  }
  return newIds.filter((id) => updatedGraph.getNode(id) !== undefined);
}

/** Convert selected shape to a path node. */
export function handleFlatten(context: SharedEngineContext): void {
  const { selectedIds } = context.state.getSelection();
  if (selectedIds.size !== 1) return;

  const nodeId = [...selectedIds][0]!;
  const node = context.state.getScene().nodes.get(nodeId);
  if (!node || hasComponent(node, 'path')) return;

  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return;

  const t = node.components.transform;
  const newNode = createNode('path', {
    transform: {
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      rotation: t.rotation,
    },
  });
  context.state.addNode(newNode);
  context.state.updateComponent(newNode.id, 'path', { subPaths, fillRule: 'nonzero' });
  context.state.removeNode(nodeId);
  context.state.select([newNode.id]);
}
