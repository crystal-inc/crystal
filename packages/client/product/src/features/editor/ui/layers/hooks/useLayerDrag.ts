import { captureSelectionSnapshot } from '@/features/editor/core/workspace/captureSelection';
import { nodeSceneTarget } from '@repo/engine/scene';
import { useState, useMemo, useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { DragEndEvent } from '@repo/ui-kit/list/drag';
import { canAcceptChildInGraph, getParentingConfig } from '@repo/engine/nodes';
import type { NodeId } from '@repo/engine/nodes';
import { sceneTargetKey, type SceneTargetKey } from '@repo/engine/scene';
import {
  moveNodePreservingWorldPosition,
  maybeAbsorbAfterPlace,
  pruneEmptyAncestors,
} from '@repo/engine/operations';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import type { SceneGraph } from '@repo/engine/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { submitWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  setEscapeLock,
  setEnterLock,
} from '@/features/editor/core/operations/locks';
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
import {
  materializeSceneGeometry,
  type SceneGeometryProjection,
} from '@repo/renderer';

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

function applySingleIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedKeys: SetCollapsedKeys,
  graph: SceneGraph,
  ports: CanvasViewStatePorts,
  projection?: SceneGeometryProjection,
): void {
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null;
  const affectedIds = new Set<string>([sourceId]);
  for (const start of [
    oldParentId,
    intent.type === 'into' ? intent.frameId : intent.newParentId,
  ]) {
    let currentId = start;
    while (currentId !== null) {
      affectedIds.add(currentId);
      currentId = graph.getNode(currentId)?.parentId ?? null;
    }
  }

  switch (intent.type) {
    case 'into': {
      const frame = graph.getNode(intent.frameId);
      if (!frame) return;
      const source = graph.getNode(sourceId);
      if (!source) return;
      if (!canAcceptChildInGraph(graph, frame, source)) return;
      const childrenIds = graph.getChildIds(intent.frameId);
      moveNodePreservingWorldPosition(
        graph,
        sourceId,
        intent.frameId,
        childrenIds.length,
      );
      maybeAbsorbAfterPlace(graph, sourceId);
      setCollapsedKeys((prev) => {
        const n = new Set(prev);
        n.delete(sceneTargetKey(nodeSceneTarget(intent.frameId)));
        return n;
      });
      break;
    }
    case 'before':
    case 'after': {
      const newParent =
        intent.newParentId != null ? graph.getNode(intent.newParentId) : null;
      const source = graph.getNode(sourceId);
      if (!source) return;
      if (newParent != null && !canAcceptChildInGraph(graph, newParent, source))
        return;

      const siblings = graph.getChildIds(intent.newParentId ?? null);
      const insertIdx = layerDropIndex(siblings, intent.type, intent.targetId);
      if (insertIdx === null) return;
      if (isLayerDropNoOp(siblings, sourceId, insertIdx)) return;

      moveNodePreservingWorldPosition(
        graph,
        sourceId,
        intent.newParentId,
        insertIdx,
      );
      maybeAbsorbAfterPlace(graph, sourceId);
      break;
    }
  }

  const newParentId =
    intent.type === 'into' ? intent.frameId : intent.newParentId;

  // Reparented OUT of its old container — prune it if it can't exist empty
  // (a group), cascading up. Runs inside the caller's `runWorkspaceAction('Move
  // layer')` so the move + prune are one undo step.
  if (newParentId !== oldParentId) {
    pruneEmptyAncestors(graph, oldParentId);
  }
  materializeSceneGeometry(
    graph,
    [...affectedIds].filter((id) => graph.getNode(id) !== undefined),
    projection,
  );

  if (
    oldParentId &&
    graph.getNode(oldParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    // Frame locks are per-user SESSION state (not the document), so setEscapeLock
    // opens no workspace action — it writes the lock store directly and is safe
    // to fire-and-forget from inside this move action.
    setEscapeLock(
      { nodeId: sourceId, parentId: oldParentId },
      graph,
      ports.locks.getState(),
    );
  }

  if (
    newParentId &&
    graph.getNode(newParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    setEnterLock(
      { nodeId: sourceId, parentId: newParentId },
      graph,
      ports.locks.getState(),
    );
  }
}

/**
 * Anchored multi-drag: the grabbed row is the anchor and lands at the drop
 * site; other selected rows are inserted around it preserving DFS order.
 * Delegates the graph mutation to `_moveSelection` (the canonical surface
 * op's pure internal — no atomic boundary, runs inside the outer
 * `runWorkspaceAction` opened by `applyIntent`).
 *
 * Lock bookkeeping (frame escape / enter locks per moved id) stays in this
 * drag controller — it's a drag-controller concern, not a move concern.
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

  // Per-id parent guard — if any selected id is rejected by the target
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
  // move runs — _moveSelection rewrites `parentId`).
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

  // Frame escape/enter locks — apply for every moved node (mirrors single-drag).
  for (const [id, oldParentId] of oldParents) {
    if (
      oldParentId &&
      graph.getNode(oldParentId)?.type === 'frame' &&
      targetParentId !== oldParentId
    ) {
      setEscapeLock(
        { nodeId: id, parentId: oldParentId },
        graph,
        ports.locks.getState(),
      );
    }
    if (
      targetParentId &&
      graph.getNode(targetParentId)?.type === 'frame' &&
      targetParentId !== oldParentId
    ) {
      setEnterLock(
        { nodeId: id, parentId: targetParentId },
        graph,
        ports.locks.getState(),
      );
    }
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
      () => {
        applySingleIntent(
          sourceId,
          intent,
          setCollapsedKeys,
          graph,
          ports,
          projection,
        );
      },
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
          // target — only the anchor is excluded by the controller's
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
