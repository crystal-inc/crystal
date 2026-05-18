import { useCallback } from 'react'
import { useListReorderDrag } from '@repo/ui-kit/list/drag'

interface PageInfo {
  id: string
  name: string
}

/** Thin wrapper over `useListReorderDrag` that adapts the page-specific order getter. */
export function usePageDrag(
  reorderPages: (order: string[]) => void | Promise<void>,
  getPages: () => readonly PageInfo[],
) {
  const getOrder = useCallback(() => getPages().map((p) => p.id), [getPages])
  return useListReorderDrag({
    rowAttribute: 'data-page-id',
    getOrder,
    onReorder: reorderPages,
  })
}
