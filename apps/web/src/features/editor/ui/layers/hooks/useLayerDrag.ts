import { useState, useMemo, useCallback } from 'react'
import { useWindowEvent } from '@repo/shared/react'
import type { DragEndEvent } from '@repo/ui-kit/list/drag'
import { canAcceptChild } from '@repo/engine/nodes'
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene'
import { setEscapeLock, setEnterLock } from '@/features/editor/core/operations/locks'
import { moveNode } from '@/features/editor/core/operations/moveNode'
import { LayerDragController, type DropIntent } from '@/features/editor/core/utils/LayerDragController';

async function applyIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void,
): Promise<void> {
  const graph = requireGraph()
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null

  switch (intent.type) {
    case 'into': {
      const frame = graph.getNode(intent.frameId)
      if (!frame) return
      const childrenIds = graph.getChildIds(intent.frameId)
      await moveNode({ nodeId: sourceId, newParentId: intent.frameId, index: childrenIds.length })
      setCollapsedIds((prev) => {
        const n = new Set(prev)
        n.delete(intent.frameId)
        return n
      })
      break
    }
    case 'before':
    case 'after': {
      const siblings = graph.getChildIds(intent.newParentId ?? null)
      const targetIdx = siblings.indexOf(intent.targetId)
      if (targetIdx === -1) return

      let insertIdx = intent.type === 'before' ? targetIdx + 1 : targetIdx

      const srcIdx = siblings.indexOf(sourceId)
      if (srcIdx !== -1 && srcIdx < insertIdx) insertIdx--
      if (insertIdx === srcIdx) return

      await moveNode({ nodeId: sourceId, newParentId: intent.newParentId, index: insertIdx })
      break
    }
  }

  const newParentId = intent.type === 'into' ? intent.frameId : intent.newParentId

  if (
    oldParentId &&
    graph.getNode(oldParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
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

/** Manages layer drag-and-drop with pointer tracking and drop intent resolution. */
export function useLayerDrag(setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [intent, setIntent] = useState<DropIntent>(null)

  const controller = useMemo(
    () =>
      new LayerDragController({
        getNodeType: (id) => requireGraph().getNode(id)?.type,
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
      if (committed) void applyIntent(event.sourceId, committed, setCollapsedIds)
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
