import {
  canAcceptChildInGraph,
  cloneNode,
  createNode,
  hasComponent,
  type BaseNode,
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
import {
  deepCloneForest,
  filterToTopLevel,
  orderedSiblingNodes,
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneGraphLike,
  type SceneGraphsByPage,
} from '@repo/engine/scene';
import {
  assignNumberedNodeNames,
  withNumberedNodeNames,
  applyPreparedSiblingReparent,
  insertionPointAfter,
  maybeCleanupNode,
  prepareSiblingAbsorption,
  removeNodesPreservingComponentInstances,
  type RemoveNodesPreservingComponentInstancesInput,
} from '@repo/engine/operations';

import type { SharedEngineContext } from '../core/EnginePlugin';
import {
  pastedPosition,
  planPasteDestination,
  pasteTargetInView,
  resolvePasteTarget,
  type PasteContext,
} from '../interactions/helpers/pastePlacement';
import { selectedNodeIdsEligibility } from '../selection/projectSceneSelection';
import {
  departedContainerInvalidations,
  materializeEngineGeometry,
} from '../systems/SceneGeometryProjection';

/**
 * In-memory clipboard for canvas-node copy. The system clipboard is
 * actively cleared on canvas copy (see `ClipboardHandler.onCopy`), so it
 * can't carry our node snapshot. We keep an independent authored clone here.
 * Paste falls back to this buffer whenever the OS clipboard has no usable
 * external content.
 *
 * TODO(text-node): once canvas text nodes ship, copying one writes its
 * text content to the OS clipboard (text/plain) so external apps can
 * paste it. Multi-element copy + SVG export to text/html is also a
 * future step. Until then, copying canvas elements means
 * "internal-only", pasting into another app gets nothing useful.
 */
export type InternalClipboardItem =
  | {
      readonly kind: 'subtree';
      /**
       * The copied node, so a paste can tell it from its own destination.
       * Absent when the item was rebuilt without a single source node (a
       * variant transferred as its own component set).
       */
      readonly sourceId?: string;
      readonly destinationParentId: string | null;
      readonly rootId: string;
      readonly nodes: readonly BaseNode[];
      /** Imported supporting definitions move with this earlier root and stay unselected. */
      readonly companionOfRootId?: string;
      /** Exact derived occurrence geometry, owned by these snapshot node IDs. */
      readonly materializedGeometryNodeIds?: readonly string[];
    }
  | {
      readonly kind: 'variant';
      readonly componentSetId: string;
      readonly variantId: string;
    };

export interface InternalClipboardSnapshot {
  readonly items: readonly InternalClipboardItem[];
  /** Opaque document-owned transfer data; renderer never reads workspace resources. */
  readonly transfer?: unknown;
}

// Owner: process clipboard. Valid until the next successful copy/reset; capacity:
// one copied selection and its captured resources. In-flight paste may retain its
// exact prior snapshot. This is canonical user clipboard content, not a scene cache.
let internalClipboard: InternalClipboardSnapshot = { items: [] };

/**
 * Remove inside a running commit and settle, in that same commit, the
 * bindings drawn through whatever the removal's repairs and detaches rewrote.
 */
function removeNodesSettlingSources(
  context: SharedEngineContext,
  scenes: SceneGraphsByPage,
  input: Omit<RemoveNodesPreservingComponentInstancesInput, 'scenes'>,
): void {
  const { sourceChangedNodes } = removeNodesPreservingComponentInstances({
    ...input,
    scenes,
  });
  context.state.settleRemovedComponentSources?.(scenes, sourceChangedNodes);
}

/** Reset hook retained for workspace/test teardown. Non-empty copies use capture. */
export function setInternalClipboard(ids: readonly string[]): void {
  if (ids.length > 0) {
    throw new Error('Use captureInternalClipboard to copy scene nodes');
  }
  internalClipboard = { items: [] };
}

/**
 * Publish clipboard items that were not copied from this graph (e.g. a browser
 * capture). Each subtree is validated before anything is published, so a
 * malformed item keeps the prior buffer.
 */
export function publishInternalClipboard(
  items: readonly InternalClipboardItem[],
  transfer?: unknown,
): void {
  validateClipboardCompanions(items);
  for (const item of items)
    if (item.kind === 'subtree' && item.nodes[0]?.id !== item.rootId)
      throw new Error('A clipboard subtree must start with its root node');
  internalClipboard = { items, transfer };
}

function validateClipboardCompanions(
  items: readonly InternalClipboardItem[],
): void {
  const prior = new Map<
    string,
    Extract<InternalClipboardItem, { kind: 'subtree' }>
  >();
  for (const item of items) {
    if (item.kind !== 'subtree') continue;
    if (item.companionOfRootId !== undefined) {
      const owner = prior.get(item.companionOfRootId);
      if (
        !owner ||
        owner.companionOfRootId !== undefined ||
        owner.destinationParentId !== item.destinationParentId
      )
        throw new Error(
          'A clipboard companion must follow its primary root in the same source space',
        );
    }
    prior.set(item.rootId, item);
  }
}

export function captureInternalClipboard(
  graph: SceneGraphLike,
  ids: readonly string[],
  captureTransfer?: (
    items: readonly InternalClipboardItem[],
    sourceNodeIds: ReadonlyMap<string, string>,
  ) => unknown,
): void {
  const sourceNodeIds = new Map<string, string>();
  const roots = orderedSiblingNodes(
    graph,
    filterToTopLevel(graph, ids)
      .map((id) => graph.getNode(id))
      .filter((node): node is BaseNode => node !== undefined),
  );
  const sources = roots.flatMap(
    (source): ({ item: InternalClipboardItem } | { source: BaseNode })[] => {
      if (hasComponent(source, 'componentVariant')) {
        const parent = graph.getParent(source.id);
        if (parent && hasComponent(parent, 'componentSet')) {
          return [
            {
              item: {
                kind: 'variant',
                componentSetId: parent.id,
                variantId: source.id,
              } satisfies InternalClipboardItem,
            },
          ];
        }
      }
      return [{ source }];
    },
  );
  const subtrees = sources.flatMap((source) =>
    'source' in source ? [source.source] : [],
  );
  const forest = deepCloneForest(
    graph,
    subtrees.map((source) => source.id),
    'independent',
  );
  let subtreeIndex = 0;
  const items = sources.map((entry): InternalClipboardItem => {
    if ('item' in entry) return entry.item;
    const source = entry.source;
    const originals = [source, ...graph.getDescendants(source.id)];
    const nodes = forest[subtreeIndex++]!;
    nodes.forEach((node, index) =>
      sourceNodeIds.set(node.id, originals[index]!.id),
    );
    return {
      kind: 'subtree',
      sourceId: source.id,
      destinationParentId: source.parentId,
      rootId: nodes[0]!.id,
      nodes,
    };
  });
  // Publish only after all capture work succeeded; a failed copy keeps the prior buffer.
  const transfer = captureTransfer?.(items, sourceNodeIds);
  internalClipboard = { items, transfer };
}

export function getInternalClipboard(): readonly InternalClipboardItem[] {
  return internalClipboard.items;
}

export function getInternalClipboardSnapshot(): InternalClipboardSnapshot {
  return internalClipboard;
}

/** Arrow keys, by the name `matchShortcutKey` reports them under. */
export const NUDGE_KEYS = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'];

const NUDGE_DIRECTIONS = {
  arrowleft: 'left',
  arrowright: 'right',
  arrowup: 'up',
  arrowdown: 'down',
} as const;

function nudgeDirection(key: string) {
  return NUDGE_DIRECTIONS[key as keyof typeof NUDGE_DIRECTIONS];
}

/** Arrow: nudge the selection one step (or one flow position). */
export function handleNudge(
  context: SharedEngineContext,
  key: string,
): void | Promise<unknown> {
  return context.state.nudgeSelection(nudgeDirection(key), 'nudge');
}

/** Shift + arrow: the big nudge. */
export function handleBigNudge(
  context: SharedEngineContext,
  key: string,
): void | Promise<unknown> {
  return context.state.nudgeSelection(nudgeDirection(key), 'big-nudge');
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
  // Only a container that reads its children reflows when one leaves; every
  // other ancestor keeps its geometry. Read before anything is removed.
  const departures = departedContainerInvalidations(graph, deletionIds);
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
    removeNodesSettlingSources(context, scenes, {
      pageId,
      components,
      nodeIds: deletionIds,
    });
    materializeEngineGeometry(context, graph, departures);
  });

  for (const id of locksToClear) context.state.clearLock(id);
  // One selection write for the whole deletion. Deselecting id by id replaces
  // the selection once per removed node, and every replacement is observed:
  // quadratic in the size of what was deleted.
  const deletedKeys = new Set(
    deletionIds.map((id) => sceneTargetKey(nodeSceneTarget(id))),
  );
  const current = context.state.getSelection().targets;
  const remaining: SceneTarget[] = [];
  for (const [key, target] of current) {
    if (!deletedKeys.has(key)) remaining.push(target);
  }
  if (remaining.length !== current.size) context.state.select(remaining);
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
    assignNumberedNodeNames(scene, [newNode]);
    scene.addNode(newNode);
    removeNodesSettlingSources(context, scenes, {
      pageId,
      components,
      nodeIds: ids,
    });
  });
  context.state.select([nodeSceneTarget(newNode.id)]);
}

/**
 * Place fresh clones of the captured source snapshots in the graph: the "internal
 * paste" half of Cmd+V (the other half is external content like SVG
 * markup / images, handled by `ClipboardHandler.onPaste`).
 *
 * Variant → instance, ComponentSet → deep clone, others → deep clone.
 * Where each copy lands follows the selection at paste time (`context`):
 * INTO one selected container, directly AFTER a selected layer, or back where
 * its source sat; see `resolvePasteTarget` / `planPasteDestination`. Every
 * destination passes `canAcceptChildInGraph` before it is written. Returns the
 * ids of the new primary roots so the caller can update selection. Imported
 * companion definitions are placed with their primary root and stay unselected.
 *
 * Lives here (not inline in `ClipboardHandler`) because it leans on
 * engine APIs (`deepCloneForest`, `hasComponent`, `prepareSiblingAbsorption`,
 * `createInstance`) that the interaction layer otherwise stays clear of.
 */
export function pasteInternalClipboard(
  context: SharedEngineContext,
  items: readonly InternalClipboardItem[],
  paste: PasteContext = { selectedIds: [] },
  /** Every root the paste wrote, its companions included. */
  onRootsPlaced?: (rootIds: readonly string[]) => void,
): string[] {
  if (items.length === 0) return [];
  validateClipboardCompanions(items);
  const graph = context.state.getGraph();
  const sourceIds = new Set(
    items.flatMap((item) =>
      item.kind === 'subtree' && item.sourceId !== undefined
        ? [item.sourceId]
        : [],
    ),
  );
  const subtrees = items.filter((item) => item.kind === 'subtree');
  const target = pasteTargetInView(
    graph,
    resolvePasteTarget(graph, paste.selectedIds, sourceIds),
    paste.viewport,
    subtrees.flatMap((item) =>
      item.companionOfRootId === undefined && item.nodes[0]
        ? [{ node: item.nodes[0], parentId: item.destinationParentId }]
        : [],
    ),
  );
  // The previously pasted root, so the next item lands after it rather than
  // between the anchor and it.
  let previousRootId: string | null = null;
  /** Where the last root placed directly after its anchor landed. */
  let lastAfter: {
    readonly rootId: string;
    readonly parentId: string | null;
    readonly index: number;
  } | null = null;
  const newIds: string[] = [];
  /** The sources and every pasted root so far: never absorbed by a copy. */
  const excludedFromAbsorption = new Set<string>(sourceIds);
  // Track every clone id created in this paste, roots AND descendants,
  // so the cleanup pass at the end can sweep degenerate child clones too,
  // not just the top-level roots. Without this, an empty text node nested
  // inside a pasted frame would persist past the paste action.
  const allCloneIds: string[] = [];
  const selectedCloneIds = new Set<string>();
  const placedRoots = new Map<string, { source: BaseNode; clone: BaseNode }>();
  const snapshotById = new Map(
    subtrees.flatMap((item) =>
      item.nodes.map((node) => [node.id, node] as const),
    ),
  );
  const subtreeByRoot = new Map(
    subtrees.map((item) => [item.rootId, item.nodes]),
  );
  const forest = deepCloneForest(
    {
      getNode: (id) => snapshotById.get(id),
      getDescendants: (id) => subtreeByRoot.get(id)?.slice(1) ?? [],
    },
    subtrees.map((item) => item.rootId),
    'independent',
  );
  let subtreeIndex = 0;

  // One graph batch for the whole paste: written node by node, every insert
  // was its own transaction; an observer pass, a re-sorted sibling order and
  // a scene publication per node, which made a large paste quadratic. Reads
  // inside the batch see its earlier writes.
  graph.batchUpdate(() =>
    withNumberedNodeNames((assignName) => {
      for (const item of items) {
        if (item.kind === 'variant') {
          const componentSet = graph.getNode(item.componentSetId);
          if (componentSet && hasComponent(componentSet, 'componentSet')) {
            const named = { type: 'frame' as const, name: componentSet.name };
            assignName(graph, named);
            context.state.createInstance(
              componentSet.id,
              pastedPosition(componentSet.components.transform),
              item.variantId,
              named.name,
            );
          }
          continue;
        }

        const clones = forest[subtreeIndex++]!;
        if (clones.length === 0) continue;
        for (const clone of clones) assignName(graph, clone);

        const materializedGeometry = new Set(
          item.materializedGeometryNodeIds ?? [],
        );
        const addClone = (
          index: number,
          parentId: string | null,
          siblingIndex?: number,
        ) => {
          const node = clones[index]!;
          if (materializedGeometry.has(item.nodes[index]!.id))
            graph.addNode(node, parentId ?? undefined, siblingIndex, {
              preserveFractionalTransform: true,
            });
          else context.state.addNode(node, parentId, siblingIndex);
        };

        let destination = planPasteDestination(
          graph,
          clones[0]!,
          item.destinationParentId,
          target,
          previousRootId,
          paste.viewport,
          (anchorId) =>
            // The root placed last sits at a known slot; the next goes right
            // after it. Searching the parent's live child order for it again,
            // once per root, made a paste quadratic in the roots it places.
            lastAfter !== null && lastAfter.rootId === anchorId
              ? { parentId: lastAfter.parentId, index: lastAfter.index + 1 }
              : insertionPointAfter(graph, anchorId),
        );
        if (item.companionOfRootId !== undefined) {
          const owner = placedRoots.get(item.companionOfRootId)!;
          const parentId = owner.clone.parentId;
          const parent =
            parentId === null ? undefined : graph.getNode(parentId);
          if (
            parentId !== null &&
            (!parent || !canAcceptChildInGraph(graph, parent, clones[0]!))
          )
            throw new Error(
              'Clipboard companion has an invalid destination parent',
            );
          const original = item.nodes[0]!.components.transform;
          const primaryOriginal = owner.source.components.transform;
          const primaryPlaced = owner.clone.components.transform;
          destination = {
            kind: 'original',
            parentId,
            index: undefined,
            position: {
              x: primaryPlaced.x + original.x - primaryOriginal.x,
              y: primaryPlaced.y + original.y - primaryOriginal.y,
            },
          };
        }
        clones[0]!.components.transform = {
          ...clones[0]!.components.transform,
          ...destination.position,
        };
        addClone(0, destination.parentId, destination.index);
        placedRoots.set(item.rootId, {
          source: item.nodes[0]!,
          clone: graph.getNode(clones[0]!.id)!,
        });
        if (destination.kind === 'after') {
          previousRootId = clones[0]!.id;
          lastAfter = {
            rootId: clones[0]!.id,
            parentId: destination.parentId,
            index: destination.index!,
          };
        }
        newIds.push(clones[0]!.id);
        excludedFromAbsorption.add(clones[0]!.id);
        if (item.companionOfRootId === undefined)
          selectedCloneIds.add(clones[0]!.id);
        allCloneIds.push(clones[0]!.id);
        const absorbed = absorbSiblingsExceptPasted(
          context.state.getGraph(),
          clones[0]!.id,
          excludedFromAbsorption,
        );
        // Reparenting a sibling before the anchor changes its actual slot.
        if (absorbed) lastAfter = null;

        for (let i = 1; i < clones.length; i++) {
          const child = clones[i]!;
          const parent = child.parentId
            ? graph.getNode(child.parentId)
            : undefined;
          if (!parent || !canAcceptChildInGraph(graph, parent, child))
            throw new Error(
              'Clipboard child has an invalid destination parent',
            );
          addClone(i, child.parentId);
          allCloneIds.push(child.id);
        }
      }
    }, 'collision-only'),
  );

  // Cleanup any degenerate clone (empty text doc, zero-size shape): applied
  // across the FULL clone set, not just the paste roots. `maybeCleanupNode`
  // no-ops on ids that have already disappeared (a removeNode call upstream
  // is recursive), so the order here doesn't matter: the descendants-of-
  // already-removed-parents case folds into a free no-op.
  const updatedGraph = context.state.getGraph();
  updatedGraph.batchUpdate(() => {
    for (const id of allCloneIds) maybeCleanupNode(updatedGraph, id);
  });
  const survivingIds = newIds.filter(
    (id) => updatedGraph.getNode(id) !== undefined,
  );
  onRootsPlaced?.(survivingIds);
  if (survivingIds.length > 0) {
    // ClipboardHandler invokes this inside its single Paste commit. Persist the
    // current Flex fixpoint here so clone semantics and both nested/owning
    // islands are one replayable receipt rather than a later render side effect.
    materializeEngineGeometry(context, updatedGraph, survivingIds);
  }
  return survivingIds.filter((id) => selectedCloneIds.has(id));
}

/**
 * A pasted absorber (a section) takes in the siblings it lands over, but never
 * the original it was copied from, nor another copy of this same paste: a
 * paste lands IN PLACE, so a section pasted over its own source would otherwise
 * swallow it. Same exclusion as an Alt-drag duplicate's terminal absorption.
 */
function absorbSiblingsExceptPasted(
  graph: SceneGraphLike,
  rootId: string,
  excludedIds: ReadonlySet<string>,
): boolean {
  const prepared = prepareSiblingAbsorption(graph, rootId);
  if (!prepared) return false;
  const children = prepared.children.filter(({ id }) => !excludedIds.has(id));
  if (children.length > 0) {
    applyPreparedSiblingReparent(graph, { ...prepared, children });
    return true;
  }
  return false;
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
    assignNumberedNodeNames(scene, [newNode]);
    scene.addNode(newNode, replacementParentId, replacementIndex);
    removeNodesSettlingSources(context, scenes, {
      pageId,
      components,
      nodeIds: [nodeId],
    });
  });
  context.state.select([nodeSceneTarget(newNode.id)]);
}
