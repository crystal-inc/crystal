import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { editorStorage, EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { PrimaryNavContext, type PrimaryNavValue } from './PrimaryNavContext';
import { SIDEBAR_VIEWS, type SidebarView } from './sidebarViews';

/** Reads the persisted view, falling back to `'file'` for an unknown / missing
 *  value (the seam already handles storage being unavailable). */
function readStoredView(): SidebarView {
  const stored = editorStorage.get<string>(EDITOR_STORAGE_KEYS.sidebarView, 'file');
  return SIDEBAR_VIEWS.some((v) => v.key === stored) ? (stored as SidebarView) : 'file';
}

/** Holds the active left-panel view, persisted through the editor storage seam
 *  (like the panels persist their width). The collapse toggle is a sibling
 *  concern — see `PanelsCollapsedProvider`. */
export function PrimaryNavProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<SidebarView>(readStoredView);

  const setView = useCallback((next: SidebarView) => {
    setViewState(next);
    editorStorage.set(EDITOR_STORAGE_KEYS.sidebarView, next);
  }, []);

  const value = useMemo<PrimaryNavValue>(() => ({ view, setView }), [view, setView]);
  return <PrimaryNavContext value={value}>{children}</PrimaryNavContext>;
}
