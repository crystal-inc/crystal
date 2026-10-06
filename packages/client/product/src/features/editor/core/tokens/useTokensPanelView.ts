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
  readonly managementOpen: boolean;
  readonly managementThemeId: string | null;
  readonly managementCreateGroupId: string | null;
  readonly openThemeCreation: (groupId?: string) => void;
  readonly openManagement: (themeId?: string) => void;
  readonly closeManagement: () => void;
  /** Open management and bring theme groups into view. */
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
  const managementOpen = useTokensPanelViewStore(
    (state) => state.managementOpen,
  );
  const managementThemeId = useTokensPanelViewStore(
    (state) => state.managementThemeId,
  );
  const managementCreateGroupId = useTokensPanelViewStore(
    (state) => state.managementCreateGroupId,
  );
  const openThemeCreation = useTokensPanelViewStore(
    (state) => state.openThemeCreation,
  );
  const openManagement = useTokensPanelViewStore(
    (state) => state.openManagement,
  );
  const closeManagement = useTokensPanelViewStore(
    (state) => state.closeManagement,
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
      managementOpen,
      managementThemeId,
      managementCreateGroupId,
      openThemeCreation,
      openManagement,
      closeManagement,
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
      managementOpen,
      managementThemeId,
      managementCreateGroupId,
      openThemeCreation,
      openManagement,
      closeManagement,
      requestThemes,
      consumeThemesRequest,
    ],
  );
}
