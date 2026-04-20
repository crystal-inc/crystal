import { useState, useMemo, useCallback, useEffect } from 'react';
import { useWindowEvent } from '@repo/ui-kit/hooks';
import type { DragEndEvent } from '@repo/ui-kit/list/drag';
import { SetDragController, type SetDropIntent } from '../components/SetDragController';

/**
 * Manages drag-to-reorder for the variable sets sidebar.
 *
 * Returns drag intent + handlers to wire into `DragProvider`/`useDraggable`.
 * `reorderSets(newOrder)` is invoked once on drop with the full new ID order.
 */
export function useSetsDrag(
  reorderSets: (newOrder: string[]) => void,
  getOrder: () => readonly string[],
) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intent, setIntent] = useState<SetDropIntent>(null);

  const controller = useMemo(
    () => new SetDragController({ onIntentChange: setIntent }),
    [],
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent) => controller.move(e.clientX, e.clientY),
    [controller],
  );

  useWindowEvent('pointermove', handlePointerMove, !!draggingId);

  useEffect(() => {
    if (!draggingId) return;
    controller.start(draggingId);
    return () => controller.cancel();
  }, [draggingId, controller]);

  const handleDragStart = useCallback(
    ({ sourceId }: { sourceId: string }) => setDraggingId(sourceId),
    [],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggingId(null);
      if (event.canceled) {
        controller.cancel();
        return;
      }
      const committed = controller.end();
      if (!committed) return;

      const currentOrder = [...getOrder()];
      const sourceId = event.sourceId;
      const filtered = currentOrder.filter((id) => id !== sourceId);
      const targetIdx = filtered.indexOf(committed.targetId);
      if (targetIdx === -1) return;

      const insertIdx = committed.type === 'before' ? targetIdx : targetIdx + 1;
      const newOrder = [
        ...filtered.slice(0, insertIdx),
        sourceId,
        ...filtered.slice(insertIdx),
      ];
      reorderSets(newOrder);
    },
    [controller, reorderSets, getOrder],
  );

  return { intent, draggingId, handleDragStart, handleDragEnd };
}
