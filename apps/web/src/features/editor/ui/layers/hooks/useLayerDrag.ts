import { useState, useMemo, useCallback, useEffect } from 'react'
import { useWindowEvent } from '@repo/ui-kit/hooks/useWindowEvent'
import type { DragEndEvent } from '@repo/ui-kit/list/drag'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { trySetEscapeLock, trySetEnterLock } from '@/features/editor/core/operations/locks'
import { moveNodePreservingWorldPosition } from '@/features/editor/core/operations/moveNode'
import { LayerDragController } from '@/features/editor/core/utils/LayerDragController'
import type { DropIntent } from '@/features/editor/core/utils/LayerDragController'

function applyIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void,
): void {
  const state = useSceneStore.getState()
  const graph = state.graph
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null

  switch (intent.type) {
    case 'into': {
      const frame = graph.getNode(intent.frameId)
      if (!frame) return
      const childrenIds = frame.components.children?.childrenIds ?? []
      moveNodePreservingWorldPosition(sourceId, intent.frameId, childrenIds.length)
      setCollapsedIds((prev) => {
        const n = new Set(prev)
        n.delete(intent.frameId)
        return n
      })
      break
    }
    case 'before':
    case 'after': {
      const parentNode = intent.newParentId ? graph.getNode(intent.newParentId) : null
      const siblings = intent.newParentId
        ? (parentNode?.components.children?.childrenIds ?? [])
        : [...graph.getRootIds()]
      const targetIdx = siblings.indexOf(intent.targetId)
      if (targetIdx === -1) return

      let insertIdx = intent.type === 'before' ? targetIdx + 1 : targetIdx

      const srcIdx = siblings.indexOf(sourceId)
      if (srcIdx !== -1 && srcIdx < insertIdx) insertIdx--
      if (insertIdx === srcIdx) return

      moveNodePreservingWorldPosition(sourceId, intent.newParentId, insertIdx)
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
    useSceneStore.getState().graph.getNode(newParentId)?.type === 'frame' &&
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
        getNodeType: (id) => useSceneStore.getState().graph.getNode(id)?.type,
        getNodeParentId: (id) => useSceneStore.getState().graph.getNode(id)?.parentId ?? null,
        getDescendantIds: (id) =>
          useSceneStore.getState().getDescendants(id).map((d) => d.id),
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

  useEffect(() => {
    if (!draggingId) return
    controller.start(draggingId)
    return () => controller.cancel()
  }, [draggingId, controller])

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
    ({ sourceId }: { sourceId: string }) => setDraggingId(sourceId),
    [],
  )

  return { draggingId, intent, handleDragEnd, getDragGroup, handleDragStart }
}
