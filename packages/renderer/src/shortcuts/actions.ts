import {
  cloneNode,
  createNode,
  hasComponent,
  isTextEditable,
  type SubPath,
} from '@repo/engine/nodes';
import {
  booleanUnion,
  booleanSubtract,
  booleanIntersect,
  booleanExclude,
  nodeToSubPaths,
  computeSubPathsBounds,
  normalizeSubPaths,
} from '@repo/engine/paths';
import { deepCloneSubtree, nodeSceneTarget } from '@repo/engine/scene';
import {
  maybeAbsorbAfterPlace,
  maybeCleanupNode,
  removeNodesPreservingComponentInstances,
} from '@repo/engine/operations';

import type { SharedEngineContext } from '../core/EnginePlugin';
import { selectedNodeIdsEligibility } from '../selection/projectSceneSelection';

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
  const selection = selectedNodeIdsEligibility(context.state.getSelection());
  if (!selection.eligible || selection.values.length !== 1) return;
  const nodeId = selection.values[0]!;
  const node = context.state.getGraph().getNode(nodeId);
  if (isTextEditable(node) && context.textEditing) {
    context.textEditing.enterEditing(nodeId);
  }
}

/** Remove all selected nodes and their descendants. */
export async function handleDelete(
  context: SharedEngineContext,
): Promise<void> {
  const selection = selectedNodeIdsEligibility(context.state.getSelection());
  if (!selection.eligible || selection.values.length === 0) return;
  const selectedIds = new Set(selection.values);

  const graph = context.state.getGraph();
  const deletionIds = [...selectedIds];
  const locksToClear = new Set<string>();
  for (const id of deletionIds) {
    for (const desc of graph.getDescendants(id)) {
      locksToClear.add(desc.id);
    }
    locksToClear.add(id);
  }

  const pageId = context.state.getActivePageId();
  const components = context.state.getComponentIndex();
  await context.state.commit('Delete', (_scene, scenes) => {
    removeNodesPreservingComponentInstances({
      pageId,
      scenes,
      components,
      nodeIds: deletionIds,
    });
  });

  for (const id of locksToClear) context.state.clearLock(id);
  for (const id of deletionIds) context.state.deselect(nodeSceneTarget(id));
}

/**
 * Boolean operation on selected paths: union (u), subtract (s), intersect (i),
 * exclude (e).
 *
 * TODO(boolean-fidelity): the current shortcut preserves its original,
 * intentionally unaudited semantics: it combines node-local contours, creates
 * a root-level path with default appearance, and Subtract consumes only the
 * first two flattened subpaths rather than a defined layer-order base plus all
 * cutters. A dedicated behavior audit must define world/parent transforms,
 * operand ordering, multi-subpath inputs, and result appearance together.
 */
export async function handleBooleanOp(
  context: SharedEngineContext,
  key: string,
): Promise<void> {
  const op = key as 'u' | 's' | 'i' | 'e';
  const selection = selectedNodeIdsEligibility(context.state.getSelection());
  if (!selection.eligible || selection.values.length < 2) return;
  const selectedIds = new Set(selection.values);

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
    case 'u':
      result = booleanUnion(allSubPaths);
      break;
    case 's':
      result = booleanSubtract(allSubPaths[0]!, allSubPaths[1]!);
      break;
    case 'i':
      result = booleanIntersect(allSubPaths);
      break;
    case 'e':
      result = booleanExclude(allSubPaths);
      break;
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
    path: { subPaths: result, fillRule: 'evenodd' },
  });
  const label = {
    u: 'Boolean Union',
    s: 'Boolean Subtract',
    i: 'Boolean Intersect',
    e: 'Boolean Exclude',
  }[op];
  const pageId = context.state.getActivePageId();
  const components = context.state.getComponentIndex();
  await context.state.commit(label, (scene, scenes) => {
    scene.addNode(newNode);
    removeNodesPreservingComponentInstances({
      pageId,
      scenes,
      components,
      nodeIds: ids,
    });
  });
  context.state.select([nodeSceneTarget(newNode.id)]);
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
export function pasteNodeIds(
  context: SharedEngineContext,
  nodeIds: readonly string[],
): string[] {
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
    if (hasComponent(node, 'componentVariant')) {
      const parent = graph.getParent(node.id);
      if (parent && hasComponent(parent, 'componentSet')) {
        const t = parent.components.transform;
        context.state.createInstance(
          parent.id,
          { x: t.x + 20, y: t.y + 20 },
          node.id,
        );
        continue;
      }
    }

    // ComponentSet or regular node → deep clone
    const clones = deepCloneSubtree(graph, id, 'independent');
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

/**
 * Convert one selected shape to an ordinary path node.
 *
 * TODO(flatten-fidelity): `nodeToSubPaths` now describes a rectangle's own
 * corner radius and smoothing, so Flatten bakes those from the model rather
 * than inventing them. That rounded-corner half is pinned by a test, so what
 * this TODO still owes is image content and container children. Both remain
 * undecided and await a separate behavior audit; do not silently invent those
 * semantics here. The supported path appearance and complete transform are
 * preserved below.
 */
export async function handleFlatten(
  context: SharedEngineContext,
): Promise<void> {
  const selection = selectedNodeIdsEligibility(context.state.getSelection());
  if (!selection.eligible || selection.values.length !== 1) return;
  const selectedIds = new Set(selection.values);

  const nodeId = [...selectedIds][0]!;
  const node = context.state.getScene().nodes.get(nodeId);
  if (!node || hasComponent(node, 'path')) return;

  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return;

  const t = node.components.transform;
  const cloned = cloneNode(node, 'variant').components;
  const parent = node.parentId
    ? context.state.getGraph().getNode(node.parentId)
    : undefined;
  // A Component Set accepts only frame-typed variants. Moving its replacement
  // path into that parent would violate the graph schema (and it may disappear
  // when removal of the last variant prunes the set), so this characterized
  // case remains root-level until the broader Flatten fidelity audit decides
  // its world-space placement. Ordinary parents are safe to preserve.
  const replacementParentId =
    parent && hasComponent(parent, 'componentSet') ? null : node.parentId;
  const replacementIndex =
    replacementParentId === node.parentId
      ? context.state.getGraph().getChildIds(node.parentId).indexOf(node.id)
      : undefined;
  const newNode = createNode('path', {
    transform: { ...t },
    appearance: { ...cloned.appearance },
    ...(cloned.fills ? { fills: cloned.fills } : {}),
    ...(cloned.strokes ? { strokes: cloned.strokes } : {}),
    ...(cloned.effects ? { effects: cloned.effects } : {}),
    path: { subPaths, fillRule: 'nonzero' },
  });
  const pageId = context.state.getActivePageId();
  const components = context.state.getComponentIndex();
  await context.state.commit('Flatten', (scene, scenes) => {
    scene.addNode(newNode, replacementParentId, replacementIndex);
    removeNodesPreservingComponentInstances({
      pageId,
      scenes,
      components,
      nodeIds: [nodeId],
    });
  });
  context.state.select([nodeSceneTarget(newNode.id)]);
}
