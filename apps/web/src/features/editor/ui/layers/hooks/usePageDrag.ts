import { useState, useMemo, useCallback, useEffect } from 'react'
import { useWindowEvent } from '@repo/ui-kit/hooks/useWindowEvent'
import type { DragEndEvent } from '@repo/ui-kit/list/drag'
import { PageDragController, type PageDropIntent } from '@/features/editor/core/utils/PageDragController'

interface PageInfo {
  id: string
  name: string
}

/** Manages page drag-and-drop with pointer tracking and drop intent resolution. */
export function usePageDrag(
  reorderPages: (order: string[]) => void,
  getPages: () => readonly PageInfo[],
) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [intent, setIntent] = useState<PageDropIntent>(null)

  const controller = useMemo(
    () =>
      new PageDragController({
        rowAttribute: 'data-page-id',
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

  const handleDragStart = useCallback(
    ({ sourceId }: { sourceId: string }) => setDraggingId(sourceId),
    [],
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggingId(null)
      if (event.canceled) {
        controller.cancel()
        return
      }
      const committed = controller.end()
      if (!committed) return

      const currentOrder = getPages().map((p) => p.id)
      const sourceId = event.sourceId
      const filtered = currentOrder.filter((id) => id !== sourceId)
      const targetIdx = filtered.indexOf(committed.targetId)
      if (targetIdx === -1) return

      const insertIdx =
        committed.type === 'before' ? targetIdx : targetIdx + 1
      const newOrder = [
        ...filtered.slice(0, insertIdx),
        sourceId,
        ...filtered.slice(insertIdx),
      ]
      reorderPages(newOrder)
    },
    [controller, reorderPages, getPages],
  )

  return { intent, draggingId, handleDragStart, handleDragEnd }
}
