import { createContext, use } from 'react';

export interface PanelContextValue {
  /** `ownGlass: false` drops the panel's own glass (it renders a plain
   *  transparent shell) so a shared glass tray can sit behind it instead. */
  state: {
    collapsed: boolean;
    width: number;
    side: 'left' | 'right';
    offset: number;
    topOffset: number;
    ownGlass: boolean;
  };
  actions: { toggle: () => void; resize: (width: number) => void };
  meta: {
    minWidth: number;
    maxWidth: number;
  };
}

/** Context for panel collapse state, width, and side. */
export const PanelContext = createContext<PanelContextValue | null>(null);

/** Returns panel state and actions. Throws outside PanelProvider. */
export function usePanelContext(): PanelContextValue {
  const ctx = use(PanelContext);
  if (!ctx)
    throw new Error('Panel.* components must be used within <Panel.Provider>');
  return ctx;
}
