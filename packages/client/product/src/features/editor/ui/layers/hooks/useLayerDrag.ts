import { captureSelectionSnapshot } from '@/features/editor/core/workspace/captureSelection';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTargetKey,
  type SceneGraph,
} from '@repo/engine/scene';
import { useState, useMemo, useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { DragEndEvent } from '@repo/ui-kit/list/drag';
import { canAcceptChildInGraph, getParentingConfig } from '@repo/engine/nodes';
import type { NodeId } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { submitWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  setEscapeLock,
  setEnterLock,
} from '@/features/editor/core/operations/locks';
import { _moveNode } from '@/features/editor/core/operations/moveNode';
import { _moveSelection } from '@/features/editor/core/operations/moveSelection';
import {
  LayerDragController,
  type DropIntent,
} from '@/features/editor/core/utils/LayerDragController';
import {
  isLayerDropNoOp,
  layerDropIndex,
} from '@/features/editor/core/utils/layerDropIndex';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import type { SceneGeometryProjection } from '@repo/renderer';

type SetCollapsedKeys = (
  fn: (prev: Set<SceneTargetKey>) => Set<SceneTargetKey>,
) => void;

/**
 * Pull the multi-selection set when the grabbed row is part of it; otherwise
 * fall back to the single grabbed id. Centralises the "multi vs single" call
 * so getDragGroup / getDescendantIds / applyIntent stay consistent.
 */
function resolveMultiSelectionIds(
  sourceId: string,
  ports: CanvasViewStatePorts,
): readonly string[] | null {
  const selected = eligibleSceneSelectionNodeIds(
    ports.selection.getState().selection,
  );
  if (!selected) return null;
  if (selected.size > 1 && selected.has(sourceId)) return [...selected];
  return [sourceId];
}

/**
 * Single-row drop: resolve the Layers intent to a parent and slot, then run
 * the canonical `_moveNode` (guard, position-preserving reparent, follow-ups)
 * inside the caller's `Move layer` action. Only panel state stays here: the
 * expanded row and the per-user frame locks.
 */
async function applySingleIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedKeys: SetCollapsedKeys,
  graph: SceneGraph,
  ports: CanvasViewStatePorts,
  projection?: SceneGeometryProjection,
): Promise<void> {
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null;
  let newParentId: string | null;
  let index: number;
  if (intent.type === 'into') {
    newParentId = intent.frameId;
    index = graph.getChildIds(intent.frameId).length;
  } else {
    newParentId = intent.newParentId;
    const siblings = graph.getChildIds(intent.newParentId ?? null);
    const insertIdx = layerDropIndex(siblings, intent.type, intent.targetId);
    if (insertIdx === null) return;
    if (isLayerDropNoOp(siblings, sourceId, insertIdx)) return;
    index = insertIdx;
  }

  const result = await _moveNode(
    { nodeId: sourceId as NodeId, newParentId, index },
    graph,
    projection,
  );
  if (!result.ok) return;

  if (intent.type === 'into') {
    setCollapsedKeys((prev) => {
      const n = new Set(prev);
      n.delete(sceneTargetKey(nodeSceneTarget(intent.frameId)));
      return n;
    });
  }
  applyFrameLocks(sourceId, oldParentId, newParentId, graph, ports);
}

/**
 * Frame locks are per-user SESSION state (not the document), so they open no
 * workspace action: they write the lock store directly and are safe to fire
 * from inside the move action.
 */
function applyFrameLocks(
  nodeId: string,
  oldParentId: string | null,
  newParentId: string | null,
  graph: SceneGraph,
  ports: CanvasViewStatePorts,
): void {
  if (newParentId === oldParentId) return;
  if (oldParentId && graph.getNode(oldParentId)?.type === 'frame') {
    setEscapeLock(
      { nodeId, parentId: oldParentId },
      graph,
      ports.locks.getState(),
    );
  }
  if (newParentId && graph.getNode(newParentId)?.type === 'frame') {
    setEnterLock(
      { nodeId, parentId: newParentId },
      graph,
      ports.locks.getState(),
    );
  }
}

/**
 * Anchored multi-drag: the grabbed row is the anchor and lands at the drop
 * site; other selected rows are inserted around it preserving DFS order.
 * Delegates the graph mutation to `_moveSelection` (the canonical surface
 * op's pure internal: no atomic boundary, runs inside the outer
 * `runWorkspaceAction` opened by `applyIntent`).
 *
 * Lock bookkeeping (frame escape / enter locks per moved id) stays in this
 * drag controller. It's a drag-controller concern, not a move concern.
 */
async function applyMultiIntent(
  anchorId: string,
  ids: readonly string[],
  intent: NonNullable<DropIntent>,
  setCollapsedKeys: SetCollapsedKeys,
  graph: SceneGraph,
  ports: CanvasViewStatePorts,
  projection?: SceneGeometryProjection,
): Promise<void> {
  // Resolve target parent + drop index from the intent.
  let targetParentId: string | null;
  let dropIndex: number;
  if (intent.type === 'into') {
    const frame = graph.getNode(intent.frameId);
    if (!frame) return;
    targetParentId = intent.frameId;
    dropIndex = graph.getChildIds(intent.frameId).length;
    setCollapsedKeys((prev) => {
      const n = new Set(prev);
      n.delete(sceneTargetKey(nodeSceneTarget(intent.frameId)));
      return n;
    });
  } else {
    targetParentId = intent.newParentId;
    const siblings = graph.getChildIds(intent.newParentId ?? null);
    const resolved = layerDropIndex(siblings, intent.type, intent.targetId);
    if (resolved === null) return;
    dropIndex = resolved;
  }

  // Per-id parent guard: if any selected id is rejected by the target
  // parent, skip the whole drop. Conservative on purpose: partial drops
  // would be surprising.
  if (targetParentId !== null) {
    const parent = graph.getNode(targetParentId);
    if (!parent) return;
    for (const id of ids) {
      const node = graph?.getNode(id);
      if (!node) return;
      if (!canAcceptChildInGraph(graph, parent, node)) return;
    }
  }

  // Snapshot pre-move parents for lock bookkeeping (must read BEFORE the
  // move runs: _moveSelection rewrites `parentId`).
  const oldParents = new Map<string, string | null>();
  for (const id of ids) {
    oldParents.set(id, graph?.getNode(id)?.parentId ?? null);
  }

  const result = await _moveSelection(
    {
      nodeIds: ids as readonly NodeId[],
      anchorId: anchorId as NodeId,
      targetParentId: targetParentId as NodeId | null,
      dropIndex,
    },
    graph,
    projection,
  );
  if (!result.ok) return;

  // Frame escape/enter locks: apply for every moved node (mirrors single-drag).
  for (const [id, oldParentId] of oldParents) {
    applyFrameLocks(id, oldParentId, targetParentId, graph, ports);
  }
}

function applyIntent(
  doc: WorkspaceDoc,
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedKeys: SetCollapsedKeys,
  graph: SceneGraph,
  ports: CanvasViewStatePorts,
  projection?: SceneGeometryProjection,
): void {
  const ids = resolveMultiSelectionIds(sourceId, ports);
  if (!ids) return;
  const selection = captureSelectionSnapshot(ports.selection.getState());
  if (ids.length > 1) {
    submitWorkspaceAction(
      doc,
      'Move layers',
      () =>
        applyMultiIntent(
          sourceId,
          ids,
          intent,
          setCollapsedKeys,
          graph,
          ports,
          projection,
        ),
      () => selection,
    ).catch((err) => console.error('Failed to move layers', err));
  } else {
    submitWorkspaceAction(
      doc,
      'Move layer',
      () =>
        applySingleIntent(
          sourceId,
          intent,
          setCollapsedKeys,
          graph,
          ports,
          projection,
        ),
      () => selection,
    ).catch((err) => console.error('Failed to move layer', err));
  }
}

/** Manages layer drag-and-drop with pointer tracking and drop intent resolution. */
export function useLayerDrag(
  setCollapsedKeys: SetCollapsedKeys,
  rowRoot?: () => Element | null,
) {
  const doc = useWorkspaceDoc();
  const ports = useCanvasPorts();
  const projection = useWorkspaceSceneContext()?.geometryProjection;
  const graph = ports.scene.getState().graph;
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intent, setIntent] = useState<DropIntent>(null);

  const controller = useMemo(
    () =>
      new LayerDragController({
        nodeAcceptsChildren: (id) => {
          const node = graph?.getNode(id);
          return node != null && getParentingConfig(node).acceptsChildren;
        },
        getNodeParentId: (id) => graph?.getNode(id)?.parentId ?? null,
        getDescendantIds: (id) => {
          const state = ports.scene.getState();
          const ids = resolveMultiSelectionIds(id, ports);
          if (!ids) return [];
          // Multi-drag: combine descendants of every selected id PLUS the
          // selected ids themselves (a selected id is never a valid drop
          // target: only the anchor is excluded by the controller's
          // sourceId check). Single-drag falls back to plain descendants.
          if (ids.length > 1) {
            const out = new Set<string>();
            for (const sid of ids) {
              if (sid !== id) out.add(sid);
              for (const d of state.getDescendants(sid)) out.add(d.id);
            }
            return [...out];
          }
          return state.getDescendants(id).map((d) => d.id);
        },
        canDrop: (sourceId, newParentId) => {
          const ids = resolveMultiSelectionIds(sourceId, ports);
          if (!ids) return false;
          if (newParentId === null) return true; // root always accepts
          const parent = graph?.getNode(newParentId);
          if (!parent || !graph) return false;
          // Multi-drag: every selected id must be accepted by the target.
          for (const id of ids) {
            const node = graph?.getNode(id);
            if (!node) return false;
            if (!canAcceptChildInGraph(graph, parent, node)) return false;
          }
          return true;
        },
        rowAttribute: 'data-layer-id',
        rowRoot,
        onIntentChange: setIntent,
      }),
    [graph, ports, rowRoot],
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent) => controller.move(e.clientX, e.clientY),
    [controller],
  );

  useWindowEvent('pointermove', handlePointerMove, !!draggingId);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggingId(null);

      if (event.canceled) {
        controller.cancel();
        return;
      }

      const committed = controller.end();
      if (committed && graph)
        applyIntent(
          doc,
          event.sourceId,
          committed,
          setCollapsedKeys,
          graph,
          ports,
          projection,
        );
    },
    [doc, controller, setCollapsedKeys, graph, ports, projection],
  );

  const getDragGroup = useCallback(
    (sourceId: string) => {
      const state = ports.scene.getState();
      const ids = resolveMultiSelectionIds(sourceId, ports);
      if (!ids) return [];
      // The DragManager already includes `sourceId` itself in the group, so
      // we only return the *extras*: other selected ids (when multi-drag) and
      // every selected id's descendants. Dedup via a Set.
      if (ids.length > 1) {
        const out = new Set<string>();
        for (const id of ids) {
          if (id !== sourceId) out.add(id);
          for (const d of state.getDescendants(id)) out.add(d.id);
        }
        return [...out];
      }
      return state.getDescendants(sourceId).map((d) => d.id);
    },
    [ports],
  );

  const handleDragStart = useCallback(
    ({ sourceId }: { sourceId: string }) => {
      setDraggingId(sourceId);
      controller.start(sourceId);
    },
    [controller],
  );

  return { draggingId, intent, handleDragEnd, getDragGroup, handleDragStart };
}
