import { useMemo } from 'react';
import {
  resolveTableColumns,
  useTokensPanelViewStore,
  type TokensPanelViewMode,
  type TokensTableColumns,
} from '../stores/tokensPanelView';
import { useTokenThemeGroups, useTokenThemes } from './useTokens';

export interface TokensPanelView {
  readonly view: TokensPanelViewMode;
  readonly setView: (view: TokensPanelViewMode) => void;
  /** Resolved against the document: a stale Theme group reads as Value. */
  readonly columns: TokensTableColumns;
  readonly setColumns: (columns: TokensTableColumns) => void;
  readonly sidebarCollapsed: boolean;
  readonly toggleSidebar: () => void;
  readonly themesRequested: boolean;
  /** Table view, left column open, Themes area brought into view. */
  readonly requestThemes: () => void;
  readonly consumeThemesRequest: () => void;
}

/** The Tokens panel's view state — the one read/write path for surfaces. */
export function useTokensPanelView(): TokensPanelView {
  const view = useTokensPanelViewStore((state) => state.view);
  const rawColumns = useTokensPanelViewStore((state) => state.columns);
  const sidebarCollapsed = useTokensPanelViewStore(
    (state) => state.sidebarCollapsed,
  );
  const themesRequested = useTokensPanelViewStore(
    (state) => state.themesRequested,
  );
  const setView = useTokensPanelViewStore((state) => state.setView);
  const setColumns = useTokensPanelViewStore((state) => state.setColumns);
  const setSidebarCollapsed = useTokensPanelViewStore(
    (state) => state.setSidebarCollapsed,
  );
  const requestThemes = useTokensPanelViewStore((state) => state.requestThemes);
  const consumeThemesRequest = useTokensPanelViewStore(
    (state) => state.consumeThemesRequest,
  );
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();

  return useMemo(
    () => ({
      view,
      setView,
      columns: resolveTableColumns(rawColumns, groups, themes),
      setColumns,
      sidebarCollapsed,
      toggleSidebar: () => setSidebarCollapsed(!sidebarCollapsed),
      themesRequested,
      requestThemes,
      consumeThemesRequest,
    }),
    [
      view,
      setView,
      rawColumns,
      groups,
      themes,
      setColumns,
      sidebarCollapsed,
      setSidebarCollapsed,
      themesRequested,
      requestThemes,
      consumeThemesRequest,
    ],
  );
}
