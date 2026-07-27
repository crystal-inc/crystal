import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  PanelsCollapsedContext,
  type PanelsCollapsedValue,
} from './PanelsCollapsedContext';

/**
 * Template-local state for the collapse-left toggle. Persisted through the
 * editor storage seam (like the active view + panel widths). Lives in a tiny
 * context next to `PrimaryNavContext` rather than a bare `useState`, so the
 * floating pill (which toggles) and the layout (which gates on `collapsed`)
 * share one source.
 */
export function PanelsCollapsedProvider({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState<boolean>(() =>
    editorStorage.get<boolean>(EDITOR_STORAGE_KEYS.sidebarCollapsed, false),
  );

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      editorStorage.set(EDITOR_STORAGE_KEYS.sidebarCollapsed, next);
      return next;
    });
  }, []);

  const value = useMemo<PanelsCollapsedValue>(
    () => ({ collapsed, toggle }),
    [collapsed, toggle],
  );

  return (
    <PanelsCollapsedContext value={value}>{children}</PanelsCollapsedContext>
  );
}
