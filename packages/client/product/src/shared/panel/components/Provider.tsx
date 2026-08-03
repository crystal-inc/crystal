import { useMemo, type ReactNode } from 'react';
import { PanelContext, type PanelContextValue } from '../context/PanelContext';

interface PanelProviderProps extends PanelContextValue {
  children: ReactNode;
}

/** Injects panel state and actions into the compound component tree. */
export function PanelProvider({
  state,
  actions,
  meta,
  children,
}: PanelProviderProps) {
  const value = useMemo<PanelContextValue>(
    () => ({ state, actions, meta }),
    [state, actions, meta],
  );

  return <PanelContext value={value}>{children}</PanelContext>;
}
