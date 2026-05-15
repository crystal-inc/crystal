import { useState, useMemo, useCallback } from 'react'
import { useWindowEvent } from '@repo/shared/react'
import type { DragEndEvent } from '@repo/ui-kit/list/drag'
import { canAcceptChild, getParentingConfig } from '@repo/engine/nodes'
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene'
import { trySetEscapeLock, trySetEnterLock } from '@/features/editor/core/operations/locks'
import { moveNodePreservingWorldPosition, maybeAbsorbAfterPlace } from '@repo/engine/operations'
import { LayerDragController, type DropIntent } from '@/features/editor/core/utils/LayerDragController';

function applyIntent(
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
      if (!canAcceptChild(frame, source, () => graph.getAncestors(intent.frameId), (id) => graph.getDescendants(id))) return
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
      if (newParent != null && !canAcceptChild(newParent, source, () => graph.getAncestors(intent.newParentId!), (id) => graph.getDescendants(id))) return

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
    trySetEscapeLock(sourceId, oldParentId)
  }

  if (
    newParentId &&
    requireGraph().getNode(newParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    trySetEnterLock(sourceId, newParentId)
  }
}

/** Manages layer drag-and-drop with pointer tracking and drop intent resolution. */
export function useLayerDrag(setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void) {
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
        getDescendantIds: (id) =>
          useSceneStore.getState().getDescendants(id).map((d) => d.id),
        canDrop: (sourceId, newParentId) => {
          if (newParentId === null) return true; // root always accepts
          const graph = requireGraph();
          const source = graph.getNode(sourceId);
          const parent = graph.getNode(newParentId);
          if (!source || !parent) return false;
          return canAcceptChild(
            parent,
            source,
            () => graph.getAncestors(newParentId),
            (id) => graph.getDescendants(id),
          );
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
      if (committed) applyIntent(event.sourceId, committed, setCollapsedIds)
    },
    [controller, setCollapsedIds],
  )

  const getDragGroup = useCallback((sourceId: string) => {
    const state = useSceneStore.getState()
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
