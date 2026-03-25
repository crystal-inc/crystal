import { useState, useMemo, useEffect, useRef, type ReactNode } from 'react';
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

  // Callbacks ref — manager always reads fresh values without needing recreation
  const callbacksRef = useRef({ getDragGroup, onDragStart, onDragEnd, activationDistance });
  useEffect(() => {
    callbacksRef.current = { getDragGroup, onDragStart, onDragEnd, activationDistance };
  });

  const manager = useMemo(
    () =>
      new DragManager({
        get activationDistance() {
          return callbacksRef.current.activationDistance;
        },
        getDragGroup(sourceId) {
          return callbacksRef.current.getDragGroup?.(sourceId) ?? [];
        },
        onDragStart(e) {
          setDragState({
            draggingId: e.sourceId,
            draggingGroupIds: new Set(e.groupIds),
          });
          callbacksRef.current.onDragStart?.(e);
        },
        onDragEnd(e) {
          setDragState(EMPTY_DRAG_STATE);
          callbacksRef.current.onDragEnd?.(e);
        },
      }),
    [],
  );

  useEffect(() => () => manager.destroy(), [manager]);

  return (
    <DragManagerContext.Provider value={manager}>
      <DragStateContext.Provider value={dragState}>
        {children}
      </DragStateContext.Provider>
    </DragManagerContext.Provider>
  );
}
