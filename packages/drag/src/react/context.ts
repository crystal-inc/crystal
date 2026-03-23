import { createContext } from 'react';
import type { DragManager } from '../core/DragManager';
import type { DragState } from '../core/types';

export const DragManagerContext = createContext<DragManager | null>(null);

export const DragStateContext = createContext<DragState>({
  draggingId: null,
  draggingGroupIds: new Set(),
});
