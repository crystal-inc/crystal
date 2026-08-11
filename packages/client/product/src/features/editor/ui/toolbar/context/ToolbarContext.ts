import { createContext, use } from 'react';

export interface ToolbarContextValue {
  state: {
    orientation: 'horizontal' | 'vertical';
    variant: 'compact' | 'default';
    selectionOwner: 'tool' | 'ai';
    openMenuId: string | null;
  };
  actions: {
    setOpenMenuId: (id: string | null) => void;
  };
  meta: Record<string, never>;
}

/** Context for toolbar layout and selection ownership. */
export const ToolbarContext = createContext<ToolbarContextValue | null>(null);

/** Returns toolbar layout and selection state. Throws outside ToolbarProvider. */
export function useToolbarContext(): ToolbarContextValue {
  const ctx = use(ToolbarContext);
  if (!ctx)
    throw new Error(
      'Toolbar.* components must be used within <Toolbar.Provider>',
    );
  return ctx;
}
