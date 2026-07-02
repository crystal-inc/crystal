import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { editorStorage, EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { PrimaryNavContext, type PrimaryNavValue } from './PrimaryNavContext';
import { LEFT_VIEWS, type LeftView } from './leftViews';

/** Reads the persisted view, falling back to `'file'` for an unknown / missing
 *  value (the seam already handles storage being unavailable). */
function readStoredView(): LeftView {
  const stored = editorStorage.get<string>(EDITOR_STORAGE_KEYS.leftView, 'file');
  return LEFT_VIEWS.some((v) => v.key === stored) ? (stored as LeftView) : 'file';
}

/** Holds the active left-panel view, persisted through the editor storage seam
 *  (like the panels persist their width). The collapse toggle is a sibling
 *  concern — see `PanelsCollapsedProvider`. */
export function PrimaryNavProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<LeftView>(readStoredView);

  const setView = useCallback((next: LeftView) => {
    setViewState(next);
    editorStorage.set(EDITOR_STORAGE_KEYS.leftView, next);
  }, []);

  const value = useMemo<PrimaryNavValue>(() => ({ view, setView }), [view, setView]);
  return <PrimaryNavContext value={value}>{children}</PrimaryNavContext>;
}
