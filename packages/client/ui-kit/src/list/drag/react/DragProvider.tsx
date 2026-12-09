import { useState, useEffect, type ReactNode } from 'react';
import { DragManager } from '../core/DragManager';
import type { DragStartEvent, DragEndEvent, DragState } from '../core/types';
import { DragManagerContext, DragStateContext } from './context';

interface DragProviderProps {
  children: ReactNode;
  activationDistance?: number;
  getDragGroup?: (sourceId: string) => string[];
  onDragStart?: (event: DragStartEvent) => void;
  onDragEnd?: (event: DragEndEvent) => void;
}

const EMPTY_DRAG_STATE: DragState = {
  draggingId: null,
  draggingGroupIds: new Set(),
};

export function DragProvider({
  children,
  activationDistance,
  getDragGroup,
  onDragStart,
  onDragEnd,
}: DragProviderProps) {
  const [dragState, setDragState] = useState<DragState>(EMPTY_DRAG_STATE);

  const [manager] = useState(
    () =>
      new DragManager({
        activationDistance,
        getDragGroup,
        onDragStart(e) {
          setDragState({
            draggingId: e.sourceId,
            draggingGroupIds: new Set(e.groupIds),
          });
          onDragStart?.(e);
        },
        onDragEnd(e) {
          setDragState(EMPTY_DRAG_STATE);
          onDragEnd?.(e);
        },
      }),
  );

  // Keep the stable manager current after commit without touching refs during render.
  useEffect(() => {
    manager.updateOptions({
      activationDistance,
      getDragGroup,
      onDragStart(e) {
        setDragState({
          draggingId: e.sourceId,
          draggingGroupIds: new Set(e.groupIds),
        });
        onDragStart?.(e);
      },
      onDragEnd(e) {
        setDragState(EMPTY_DRAG_STATE);
        onDragEnd?.(e);
      },
    });
  });

  useEffect(() => () => manager.destroy(), [manager]);

  return (
    <DragManagerContext.Provider value={manager}>
      <DragStateContext.Provider value={dragState}>
        {children}
      </DragStateContext.Provider>
    </DragManagerContext.Provider>
  );
}
