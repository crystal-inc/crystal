import { useListReorderDrag } from '@repo/ui-kit/list/drag';

/** Thin wrapper over `useListReorderDrag` for the sets sidebar. */
export function useSetsDrag(
  reorderSets: (newOrder: string[]) => void,
  getOrder: () => readonly string[],
) {
  return useListReorderDrag({
    rowAttribute: 'data-set-id',
    getOrder,
    onReorder: reorderSets,
  });
}
