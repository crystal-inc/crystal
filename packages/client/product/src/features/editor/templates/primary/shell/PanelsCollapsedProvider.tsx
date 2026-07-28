import { useMemo, type ReactNode } from 'react';
import {
  PanelsCollapsedContext,
  type PanelsCollapsedValue,
} from './PanelsCollapsedContext';

/**
 * Compatibility bridge for editor chrome that still reads the focused
 * left-collapse context. State and persistence are owned by the always-mounted
 * shared panel controller in `PrimaryEditorBody`.
 */
type PanelsCollapsedProviderProps = PanelsCollapsedValue & {
  children: ReactNode;
};

export function PanelsCollapsedProvider({
  collapsed,
  toggle,
  children,
}: PanelsCollapsedProviderProps) {
  if (collapsed === undefined || toggle === undefined) {
    throw new Error('PanelsCollapsedProvider requires collapsed and toggle');
  }

  const value = useMemo<PanelsCollapsedValue>(
    () => ({ collapsed, toggle }),
    [collapsed, toggle],
  );

  return (
    <PanelsCollapsedContext value={value}>{children}</PanelsCollapsedContext>
  );
}
