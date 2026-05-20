import { useState, useMemo, useCallback } from 'react'
import { useWindowEvent } from '@repo/shared/react'
import type { DragEndEvent } from '@repo/ui-kit/list/drag'
import { canAcceptChildInGraph, getParentingConfig } from '@repo/engine/nodes'
import {
  moveNodePreservingWorldPosition,
  maybeAbsorbAfterPlace,
} from '@repo/engine/operations'
import type { WorkspaceDoc } from '@repo/workspace'
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext'
import { setEscapeLock, setEnterLock } from '@/features/editor/core/operations/locks'
import { moveMultiSelection } from '@/features/editor/core/operations/moveMultiSelection'
import { LayerDragController, type DropIntent } from '@/features/editor/core/utils/LayerDragController';

/**
 * Pull the multi-selection set when the grabbed row is part of it; otherwise
 * fall back to the single grabbed id. Centralises the "multi vs single" call
 * so getDragGroup / getDescendantIds / applyIntent stay consistent.
 */
function resolveMultiSelectionIds(sourceId: string): readonly string[] {
  const selected = useSelectionStore.getState().selectedIds
  if (selected.size > 1 && selected.has(sourceId)) return [...selected]
  return [sourceId]
}

function applySingleIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void,
): void {
  const graph = requireGraph()
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null

  switch (intent.type) {
    case 'into': {
      const frame = graph.getNode(intent.frameId)
      if (!frame) return
      const source = graph.getNode(sourceId)
      if (!source) return
      if (!canAcceptChildInGraph(graph, frame, source)) return
      const childrenIds = graph.getChildIds(intent.frameId)
      moveNodePreservingWorldPosition(graph, sourceId, intent.frameId, childrenIds.length)
      maybeAbsorbAfterPlace(graph, sourceId)
      setCollapsedIds((prev) => {
        const n = new Set(prev)
        n.delete(intent.frameId)
        return n
      })
      break
    }
    case 'before':
    case 'after': {
      const newParent = intent.newParentId != null ? graph.getNode(intent.newParentId) : null
      const source = graph.getNode(sourceId)
      if (!source) return
      if (newParent != null && !canAcceptChildInGraph(graph, newParent, source)) return

      const siblings = graph.getChildIds(intent.newParentId ?? null)
      const targetIdx = siblings.indexOf(intent.targetId)
      if (targetIdx === -1) return

      let insertIdx = intent.type === 'before' ? targetIdx + 1 : targetIdx

      const srcIdx = siblings.indexOf(sourceId)
      if (srcIdx !== -1 && srcIdx < insertIdx) insertIdx--
      if (insertIdx === srcIdx) return

      moveNodePreservingWorldPosition(graph, sourceId, intent.newParentId, insertIdx)
      maybeAbsorbAfterPlace(graph, sourceId)
      break
    }
  }

  const newParentId = intent.type === 'into' ? intent.frameId : intent.newParentId

  if (
    oldParentId &&
    graph.getNode(oldParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    // setEscapeLock is async but wrapped in a nested atomic — when called
    // inside the outer doc.atomic the writes run synchronously via the
    // reentrant fast path. Fire-and-forget is safe here.
    void setEscapeLock({ nodeId: sourceId, parentId: oldParentId })
  }

  if (
    newParentId &&
    requireGraph().getNode(newParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    void setEnterLock({ nodeId: sourceId, parentId: newParentId })
  }
}

/**
 * Anchored multi-drag: the grabbed row is the anchor and lands at the drop
 * site; other selected rows are inserted around it preserving DFS order.
 * Indices come from `moveMultiSelection`; each id is moved via
 * `moveNodePreservingWorldPosition` so visual positions are kept under the
 * new parent. Sibling-shift inside the same parent is handled implicitly by
 * fractional indices — each move sees the latest sibling list inside the
 * outer transaction.
 */
function applyMultiIntent(
  anchorId: string,
  ids: readonly string[],
  intent: NonNullable<DropIntent>,
  setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void,
): void {
  const graph = requireGraph()

  // Resolve target parent + drop index from the intent.
  let targetParentId: string | null
  let dropIndex: number
  if (intent.type === 'into') {
    const frame = graph.getNode(intent.frameId)
    if (!frame) return
    targetParentId = intent.frameId
    dropIndex = graph.getChildIds(intent.frameId).length
    setCollapsedIds((prev) => {
      const n = new Set(prev)
      n.delete(intent.frameId)
      return n
    })
  } else {
    targetParentId = intent.newParentId
    const siblings = graph.getChildIds(intent.newParentId ?? null)
    const targetIdx = siblings.indexOf(intent.targetId)
    if (targetIdx === -1) return
    dropIndex = intent.type === 'before' ? targetIdx + 1 : targetIdx
  }

  // Per-id parent guard — if any selected id is rejected by the target
  // parent, skip the whole drop. Conservative on purpose: partial drops
  // would be surprising.
  if (targetParentId !== null) {
    const parent = graph.getNode(targetParentId)
    if (!parent) return
    for (const id of ids) {
      const node = graph.getNode(id)
      if (!node) return
      if (!canAcceptChildInGraph(graph, parent, node)) return
    }
  }

  const plan = moveMultiSelection(graph, ids, anchorId, targetParentId, dropIndex)
  if (plan.size === 0) return

  // Snapshot pre-move parents for lock bookkeeping.
  const oldParents = new Map<string, string | null>()
  for (const id of plan.keys()) {
    oldParents.set(id, graph.getNode(id)?.parentId ?? null)
  }

  // Move each node in DFS-bracket order so successive fractional indices
  // resolve against the up-to-date sibling list.
  for (const [id, { parentId, index }] of plan) {
    moveNodePreservingWorldPosition(graph, id, parentId, index)
  }
  // Sections sweep overlapping siblings on placement — invoke per id after
  // all moves have settled.
  for (const id of plan.keys()) {
    maybeAbsorbAfterPlace(graph, id)
  }

  // Frame escape/enter locks — apply for every moved node (mirrors single-drag).
  for (const [id, oldParentId] of oldParents) {
    if (
      oldParentId &&
      graph.getNode(oldParentId)?.type === 'frame' &&
      targetParentId !== oldParentId
    ) {
      void setEscapeLock({ nodeId: id, parentId: oldParentId })
    }
    if (
      targetParentId &&
      graph.getNode(targetParentId)?.type === 'frame' &&
      targetParentId !== oldParentId
    ) {
      void setEnterLock({ nodeId: id, parentId: targetParentId })
    }
  }
}

function applyIntent(
  doc: WorkspaceDoc,
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void,
): void {
  const ids = resolveMultiSelectionIds(sourceId)
  if (ids.length > 1) {
    doc
      .atomic('Move layers', () => {
        applyMultiIntent(sourceId, ids, intent, setCollapsedIds)
      })
      .catch((err) => console.error('Failed to move layers', err))
  } else {
    doc
      .atomic('Move layer', () => {
        applySingleIntent(sourceId, intent, setCollapsedIds)
      })
      .catch((err) => console.error('Failed to move layer', err))
  }
}

/** Manages layer drag-and-drop with pointer tracking and drop intent resolution. */
export function useLayerDrag(setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void) {
  const doc = useWorkspaceDoc()
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [intent, setIntent] = useState<DropIntent>(null)

  const controller = useMemo(
    () =>
      new LayerDragController({
        nodeAcceptsChildren: (id) => {
          const node = requireGraph().getNode(id);
          return node != null && getParentingConfig(node).acceptsChildren;
        },
        getNodeParentId: (id) => requireGraph().getNode(id)?.parentId ?? null,
        getDescendantIds: (id) => {
          const state = useSceneStore.getState()
          const ids = resolveMultiSelectionIds(id)
          // Multi-drag: combine descendants of every selected id PLUS the
          // selected ids themselves (a selected id is never a valid drop
          // target — only the anchor is excluded by the controller's
          // sourceId check). Single-drag falls back to plain descendants.
          if (ids.length > 1) {
            const out = new Set<string>()
            for (const sid of ids) {
              if (sid !== id) out.add(sid)
              for (const d of state.getDescendants(sid)) out.add(d.id)
            }
            return [...out]
          }
          return state.getDescendants(id).map((d) => d.id)
        },
        canDrop: (sourceId, newParentId) => {
          if (newParentId === null) return true; // root always accepts
          const graph = requireGraph();
          const parent = graph.getNode(newParentId);
          if (!parent) return false;
          // Multi-drag: every selected id must be accepted by the target.
          const ids = resolveMultiSelectionIds(sourceId)
          for (const id of ids) {
            const node = graph.getNode(id)
            if (!node) return false
            if (!canAcceptChildInGraph(graph, parent, node)) return false
          }
          return true
        },
        rowAttribute: 'data-layer-id',
        onIntentChange: setIntent,
      }),
    [],
  )

  const handlePointerMove = useCallback(
    (e: PointerEvent) => controller.move(e.clientX, e.clientY),
    [controller],
  )

  useWindowEvent('pointermove', handlePointerMove, !!draggingId)

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggingId(null)

      if (event.canceled) {
        controller.cancel()
        return
      }

      const committed = controller.end()
      if (committed) applyIntent(doc, event.sourceId, committed, setCollapsedIds)
    },
    [doc, controller, setCollapsedIds],
  )

  const getDragGroup = useCallback((sourceId: string) => {
    const state = useSceneStore.getState()
    const ids = resolveMultiSelectionIds(sourceId)
    // The DragManager already includes `sourceId` itself in the group, so
    // we only return the *extras*: other selected ids (when multi-drag) and
    // every selected id's descendants. Dedup via a Set.
    if (ids.length > 1) {
      const out = new Set<string>()
      for (const id of ids) {
        if (id !== sourceId) out.add(id)
        for (const d of state.getDescendants(id)) out.add(d.id)
      }
      return [...out]
    }
    return state.getDescendants(sourceId).map((d) => d.id)
  }, [])

  const handleDragStart = useCallback(
    ({ sourceId }: { sourceId: string }) => {
      setDraggingId(sourceId)
      controller.start(sourceId)
    },
    [controller],
  )

  return { draggingId, intent, handleDragEnd, getDragGroup, handleDragStart }
}
