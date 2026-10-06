import { afterEach, describe, expect, it } from 'vitest';
import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';
import {
  VALUE_COLUMNS,
  resolveTableColumns,
  useTokensPanelViewStore,
} from '@/features/editor/core/stores/tokensPanelView';

function group(id: string, themeIds: string[]): TokenThemeGroup {
  return { id, name: id, themeIds };
}
function theme(id: string, groupId: string): TokenTheme {
  return { id, name: id, groupId, sets: [] };
}

describe('resolveTableColumns', () => {
  const groups = new Map([
    ['mode', group('mode', ['light'])],
    ['empty', group('empty', [])],
    ['stale', group('stale', ['gone'])],
  ]);
  const themes = new Map([['light', theme('light', 'mode')]]);

  it('keeps Value columns', () => {
    expect(resolveTableColumns(VALUE_COLUMNS, groups, themes)).toEqual({
      kind: 'value',
    });
  });

  it('keeps a group that has Themes', () => {
    expect(
      resolveTableColumns({ kind: 'themes', groupId: 'mode' }, groups, themes),
    ).toEqual({ kind: 'themes', groupId: 'mode' });
  });

  it('falls back to Value columns for a missing or empty group', () => {
    for (const groupId of ['deleted', 'empty', 'stale']) {
      expect(
        resolveTableColumns({ kind: 'themes', groupId }, groups, themes),
      ).toEqual({ kind: 'value' });
    }
  });
});

describe('tokensPanelView store', () => {
  afterEach(() => {
    useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
  });

  it('starts on the List with Value columns and the left column open', () => {
    const state = useTokensPanelViewStore.getState();
    expect(state.view).toBe('list');
    expect(state.columns).toEqual({ kind: 'value' });
    expect(state.sidebarCollapsed).toBe(false);
    expect(state.themesRequested).toBe(false);
  });

  it('opens theme management while preserving the main view', () => {
    const store = useTokensPanelViewStore.getState();
    store.setSidebarCollapsed(true);
    store.requestThemes();
    const next = useTokensPanelViewStore.getState();
    expect(next.view).toBe('list');
    expect(next.managementOpen).toBe(true);
    expect(next.sidebarCollapsed).toBe(true);
    expect(next.themesRequested).toBe(true);
    next.consumeThemesRequest();
    expect(useTokensPanelViewStore.getState().themesRequested).toBe(false);
  });
});
