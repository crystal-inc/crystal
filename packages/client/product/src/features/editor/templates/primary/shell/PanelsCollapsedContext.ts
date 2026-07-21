import { createContext, use } from 'react';

export interface PanelsCollapsedValue {
  /** When true, the LEFT cluster (rail + main panel + shared glass) is hidden. */
  collapsed: boolean;
  /** Flip + persist the collapsed flag through the editor storage seam. */
  toggle: () => void;
}

/** Collapse-left state, shared by the floating workspace pill (whose button
 *  calls `toggle`) and the layout (which gates the left cluster on `collapsed`).
 *  A sibling concern to `PrimaryNavContext` — see `PanelsCollapsedProvider`. */
export const PanelsCollapsedContext = createContext<PanelsCollapsedValue | null>(null);

/** Returns the collapse flag + toggle. Throws outside the provider. */
export function usePanelsCollapsed(): PanelsCollapsedValue {
  const ctx = use(PanelsCollapsedContext);
  if (!ctx) {
    throw new Error('usePanelsCollapsed must be used within <PanelsCollapsedProvider>');
  }
  return ctx;
}
