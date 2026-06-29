import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { PrimaryNavContext, type PrimaryNavValue } from './PrimaryNavContext';
import { LEFT_VIEWS, type LeftView } from './leftViews';

const STORAGE_KEY = 'editor:leftView';

/** Reads the persisted view, falling back to `'file'` for an unknown / missing
 *  value or when storage is unavailable (private mode / SSR). */
function readStoredView(): LeftView {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && LEFT_VIEWS.some((v) => v.key === stored)) {
      return stored as LeftView;
    }
  } catch {
    // storage unavailable — fall through to the default
  }
  return 'file';
}

/** Holds the active left-panel view, persisted to localStorage (like the panels
 *  persist their width). Wraps the editor body in the primary layout. */
export function PrimaryNavProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<LeftView>(readStoredView);

  const setView = useCallback((next: LeftView) => {
    setViewState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable — keep the in-memory state, skip persistence
    }
  }, []);

  const value = useMemo<PrimaryNavValue>(() => ({ view, setView }), [view, setView]);
  return <PrimaryNavContext value={value}>{children}</PrimaryNavContext>;
}
