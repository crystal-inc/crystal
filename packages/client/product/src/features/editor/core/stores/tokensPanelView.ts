/**
 * Client-local navigation for the main List/Table and Manage Sets & Themes,
 * including comparison columns and one-shot theme setup requests.
 *
 * Client-local like the active Token Set: two people in one document look at
 * it differently. It holds what the user CHOSE; a Columns choice naming a group
 * that no longer has Themes is resolved on read (`resolveTableColumns`), never
 * rewritten here.
 */
import { create } from 'zustand';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';

export type TokensPanelViewMode = 'list' | 'table';

export type TokensTableColumns =
  | { readonly kind: 'value' }
  | { readonly kind: 'themes'; readonly groupId: string };

export const VALUE_COLUMNS: TokensTableColumns = { kind: 'value' };

interface TokensPanelViewState {
  readonly view: TokensPanelViewMode;
  readonly columns: TokensTableColumns;
  readonly sidebarCollapsed: boolean;
  /** Set by "Set up themes" / "Edit themes"; the Themes area consumes it. */
  readonly themesRequested: boolean;
  readonly managementOpen: boolean;
  readonly managementThemeId: string | null;
  readonly managementCreateGroupId: string | null;
  setView(view: TokensPanelViewMode): void;
  setColumns(columns: TokensTableColumns): void;
  setSidebarCollapsed(collapsed: boolean): void;
  requestThemes(): void;
  consumeThemesRequest(): void;
  openManagement(themeId?: string): void;
  openThemeCreation(groupId?: string): void;
  closeManagement(): void;
}

export const useTokensPanelViewStore = create<TokensPanelViewState>((set) => ({
  view: 'list',
  columns: VALUE_COLUMNS,
  sidebarCollapsed: false,
  themesRequested: false,
  managementOpen: false,
  managementThemeId: null,
  managementCreateGroupId: null,
  setView: (view) => set({ view }),
  setColumns: (columns) => set({ columns }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  requestThemes: () =>
    set({
      managementOpen: true,
      managementThemeId: null,
      managementCreateGroupId: null,
      themesRequested: true,
    }),
  consumeThemesRequest: () => set({ themesRequested: false }),
  openManagement: (themeId) =>
    set({
      managementOpen: true,
      managementThemeId: themeId ?? null,
      managementCreateGroupId: null,
    }),
  openThemeCreation: (groupId) =>
    set({
      managementOpen: true,
      managementThemeId: null,
      managementCreateGroupId: groupId ?? UNGROUPED_TOKEN_THEME_GROUP_ID,
    }),
  closeManagement: () =>
    set({
      managementOpen: false,
      managementThemeId: null,
      managementCreateGroupId: null,
      themesRequested: false,
    }),
}));

/**
 * The Columns choice as the document can honour it: a Theme-columns choice
 * whose group is gone, or holds no live Theme, reads as Value columns.
 */
export function resolveTableColumns(
  columns: TokensTableColumns,
  groups: ReadonlyMap<string, TokenThemeGroup>,
  themes: ReadonlyMap<string, TokenTheme>,
): TokensTableColumns {
  if (columns.kind === 'value') return columns;
  const group = groups.get(columns.groupId);
  const hasTheme = group?.themeIds.some((id) => themes.has(id)) ?? false;
  return hasTheme ? columns : VALUE_COLUMNS;
}
