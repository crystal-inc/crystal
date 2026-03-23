import { useContext, useCallback } from 'react';
import { DragManagerContext, DragStateContext } from './context';

export function useDraggable(id: string) {
  const manager = useContext(DragManagerContext);
  const { draggingId, draggingGroupIds } = useContext(DragStateContext);

  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!manager || !el) return;
      return manager.register(id, el);
    },
    [manager, id],
  );

  return {
    ref,
    /** True only if this item is the drag source */
    isDragging: draggingId === id,
    /** True if this item is in the active drag group but is NOT the source */
    isGroupMember: draggingGroupIds.has(id) && draggingId !== id,
  };
}
