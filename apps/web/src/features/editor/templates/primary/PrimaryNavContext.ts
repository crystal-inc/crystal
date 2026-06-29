import { createContext, use } from 'react';

/** Which content the main left panel shows. The rail switches between these. */
export type LeftView = 'file' | 'assets' | 'variables';

export interface PrimaryNavValue {
  view: LeftView;
  setView: (view: LeftView) => void;
}

/** Active left-panel view + setter. Template-local wiring — not a store. */
export const PrimaryNavContext = createContext<PrimaryNavValue | null>(null);

/** Returns the active left-panel view + setter. Throws outside the provider. */
export function usePrimaryNav(): PrimaryNavValue {
  const ctx = use(PrimaryNavContext);
  if (!ctx) {
    throw new Error('usePrimaryNav must be used within <PrimaryNavProvider>');
  }
  return ctx;
}
