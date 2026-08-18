import { createContext, use } from 'react';
import type { PanelSide } from '../geometry';

export interface PanelContextValue {
  state: {
    collapsed: boolean;
    /** Extent along the panel's own axis — width for left/right, height for top/bottom. */
    size: number;
    side: PanelSide;
    offset: number;
    topOffset: number;
  };
  actions: { toggle: () => void; resize: (size: number) => void };
  meta: {
    minSize: number;
    maxSize: number;
  };
}

/** Context for panel collapse state, size, and side. */
export const PanelContext = createContext<PanelContextValue | null>(null);

/** Returns panel state and actions. Throws outside PanelProvider. */
export function usePanelContext(): PanelContextValue {
  const ctx = use(PanelContext);
  if (!ctx)
    throw new Error('Panel.* components must be used within <Panel.Provider>');
  return ctx;
}
