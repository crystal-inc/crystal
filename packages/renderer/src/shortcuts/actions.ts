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
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  maybeAbsorbAfterPlace,
  maybeCleanupNode,
  prepareDuplicateForest,
  removeNodesPreservingComponentInstances,
  type DuplicateForestPlacement,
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
 * How far a pasted root sits from where the duplicate itself lands, in world
 * units on both axes — the visible nudge that keeps a paste from hiding
 * underneath what it was copied from.
 */
const PASTE_OFFSET = 20;

/** Paste places every root at the forest's own default destination. */
const NO_PLACEMENT: DuplicateForestPlacement = new Map();

/**
 * Place copies of the given source nodes in the graph — the "internal
 * paste" half of Cmd+V (the other half is external content like SVG
 * markup / images, handled by `ClipboardHandler.onPaste`).
 *
 * WHAT a copy is belongs to `prepareDuplicateForest` and nowhere else: a direct
 * variant becomes an instance of its set placed as a sibling of it, anything
 * else — a whole ComponentSet, an existing instance, a plain shape — becomes an
 * independent deep clone whose references into the copied material follow the
 * copies while references outside it stay put. One forest carries the whole
 * paste, so an instance and the ComponentSet it points at, pasted together,
 * arrive pointing at each other's copies. Preparation is all-or-nothing: a
 * clipboard id that no longer resolves pastes NOTHING rather than the survivors.
 *
 * WHERE a copy lands is this function's own policy, and it is the same one
 * sentence for every kind of root: twenty world units right and down from where
 * the duplicate itself lands, measured in that root's own parent space. For an
 * ordinary node the duplicate lands exactly on its source, so this is the
 * familiar +20/+20 from the source. For a direct variant the duplicate is an
 * instance carrying the variant's own world placement out into the set's parent
 * space, so the copy appears beside the VARIANT that was copied — previously it
 * was offset from the SET's box instead, which put every variant of one set's
 * paste in the same spot.
 *
 * No placement is supplied to the forest, so no `canAcceptChildInGraph` check is
 * owed here: every root lands at the destination the forest itself chose (see
 * `DuplicateRootPlacement.parentId`'s documented precondition, which an ABSENT
 * placement cannot violate).
 *
 * Returns the ids of the surviving copy roots so the caller can update the
 * selection.
 */
export function pasteNodeIds(
  context: SharedEngineContext,
  nodeIds: readonly string[],
): string[] {
  if (nodeIds.length === 0) return [];
  const graph = context.state.getGraph();

  const prepared = prepareDuplicateForest(graph, nodeIds);
  if (!prepared.ok) return [];
  const materialized = prepared.prepared.materialize(graph, NO_PLACEMENT);
  if (!materialized.ok) return [];
  const rootIds = materialized.rootIds;

  // The forest's whole node set, read back from the graph now that it is
  // written. Collected BEFORE absorption so a pre-existing sibling that a
  // pasted section merely absorbed never enters the cleanup sweep below.
  const pastedIds: string[] = [];
  for (const rootId of rootIds) {
    pastedIds.push(rootId);
    for (const descendant of graph.getDescendants(rootId)) {
      pastedIds.push(descendant.id);
    }
  }

  for (const rootId of rootIds) {
    const transform = graph.getNode(rootId)?.components.transform;
    if (!transform) continue;
    graph.updateComponent(rootId, 'transform', {
      x: transform.x + PASTE_OFFSET,
      y: transform.y + PASTE_OFFSET,
    });
  }

  // Absorption runs once the whole forest is placed and offset, so a pasted
  // section sweeps the siblings it visibly covers — including the other roots
  // of the same paste, which the old add-then-absorb-per-root loop could only
  // see if they happened to come earlier in the request.
  for (const rootId of rootIds) {
    maybeAbsorbAfterPlace(graph, rootId);
  }

  // Cleanup any degenerate copy (empty text doc, zero-size shape) — applied
  // across the FULL forest, not just its roots. `maybeCleanupNode` no-ops on
  // ids that have already disappeared (a removeNode call upstream is
  // recursive), so the order here doesn't matter — the descendants-of-
  // already-removed-parents case folds into a free no-op.
  for (const id of pastedIds) {
    maybeCleanupNode(graph, id);
  }
  return rootIds.filter((id) => graph.getNode(id) !== undefined);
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
