import { createContext, use } from 'react';

export interface AppShellContextValue {
  state: {
    leftCollapsed: boolean;
    rightCollapsed: boolean;
  };
  actions: {
    toggleLeft(): void;
    toggleRight(): void;
    back(): void;
    forward(): void;
  };
  // Intentionally reserved for future injected, non-reactive metadata.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  meta: {};
}

export const AppShellContext = createContext<AppShellContextValue | null>(null);

export function useAppShellContext(): AppShellContextValue {
  const context = use(AppShellContext);
  if (!context) {
    throw new Error(
      'AppShell.* components must be used within <AppShell.Provider>',
    );
  }
  return context;
}
