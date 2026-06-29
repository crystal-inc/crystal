import { useMemo, useState, type ReactNode } from 'react';
import {
  PrimaryNavContext,
  type LeftView,
  type PrimaryNavValue,
} from './PrimaryNavContext';

/** Holds the active left-panel view. Wraps the editor body in the primary layout. */
export function PrimaryNavProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<LeftView>('file');
  const value = useMemo<PrimaryNavValue>(() => ({ view, setView }), [view]);
  return <PrimaryNavContext value={value}>{children}</PrimaryNavContext>;
}
