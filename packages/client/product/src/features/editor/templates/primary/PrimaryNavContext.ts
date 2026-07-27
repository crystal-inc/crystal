import { createContext, use } from 'react';
// Type-only — erased at runtime, so importing the union from `leftViews` (which
// imports `usePrimaryNav` from here) creates NO runtime cycle.
import type { SidebarView } from './sidebarViews';

export interface PrimaryNavValue {
  /** Which view fills the main left panel (File / Assets / Variables). */
  view: SidebarView;
  setView: (view: SidebarView) => void;
}

/** Active left-panel view + setter, persisted (see `PrimaryNavProvider`). The
 *  collapse toggle is a sibling concern — see `usePanelsCollapsed`. Template-
 *  local wiring, not a store. */
export const PrimaryNavContext = createContext<PrimaryNavValue | null>(null);

/** Returns the active left-panel view + setter. Throws outside the provider. */
export function usePrimaryNav(): PrimaryNavValue {
  const ctx = use(PrimaryNavContext);
  if (!ctx) {
    throw new Error('usePrimaryNav must be used within <PrimaryNavProvider>');
  }
  return ctx;
}
