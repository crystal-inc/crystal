import { useMemo, type ReactNode } from 'react';
import {
  AppShellContext,
  type AppShellContextValue,
} from '../context/AppShellContext';

interface AppShellProviderProps extends AppShellContextValue {
  children: ReactNode;
}

/** Injects shell state and actions. The owning composition manages them. */
export function AppShellProvider({
  state,
  actions,
  meta,
  children,
}: AppShellProviderProps) {
  const value = useMemo<AppShellContextValue>(
    () => ({ state, actions, meta }),
    [state, actions, meta],
  );

  return <AppShellContext value={value}>{children}</AppShellContext>;
}
