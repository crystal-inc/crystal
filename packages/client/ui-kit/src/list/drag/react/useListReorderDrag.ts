import { useState, useMemo, useCallback, useEffect } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  ListReorderController,
  type ReorderDropIntent,
} from '../core/ListReorderController';
import type { DragEndEvent } from '../core/types';

export interface UseListReorderDragOptions {
  /** Data attribute that tags each draggable row, e.g. `data-page-id`. */
  rowAttribute: string;
  /** Fresh snapshot of the current flat id order at drop time. */
  getOrder: () => readonly string[];
  /** Called once with the committed new order when the drop lands. */
  onReorder: (newOrder: string[]) => void;
}

/**
 * Drag-to-reorder a flat list of DOM rows.
 *
 * Wire `intent` to row-level drop indicators, pass `onDragStart`/`onDragEnd`
 * to `DragProvider`, and tag each row with the caller's `rowAttribute`.
 * The hook owns pointer tracking and emits one `onReorder(newOrder)` call
 * at drop commit.
 */
export function useListReorderDrag({
  rowAttribute,
  getOrder,
  onReorder,
}: UseListReorderDragOptions) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intent, setIntent] = useState<ReorderDropIntent>(null);

  const controller = useMemo(
    () =>
      new ListReorderController({ rowAttribute, onIntentChange: setIntent }),
    [rowAttribute],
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
      onReorder([
        ...filtered.slice(0, insertIdx),
        sourceId,
        ...filtered.slice(insertIdx),
      ]);
    },
    [controller, onReorder, getOrder],
  );

  return { intent, draggingId, handleDragStart, handleDragEnd };
}
