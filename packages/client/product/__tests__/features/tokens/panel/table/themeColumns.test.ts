import { describe, expect, it } from 'vitest';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import type {
  MaterializedToken,
  TokenSetStatus,
  TokenStore,
  TokenType,
} from '@repo/engine/tokens';
import {
  deriveThemeColumnRows,
  sameAsFirst,
  themeColumnsFor,
} from '@/features/tokens/panel/table/domain/themeColumns';
import { setTestToken } from '../../../../_tokenTestUtils';

/**
 * Every snapshot here is the engine's own (`getResolutionSnapshot` under one
 * Theme), so the supplier is checked against what the cascade actually did.
 */
function store(): TokenStore {
  const tokens = createStandaloneTokenStore();
  for (const id of ['core', 'light', 'dark']) {
    tokens.addSet({ id, name: `${id}-set`, tokens: {} });
  }
  return tokens;
}
function put(tokens: TokenStore, setId: string, path: string, type: TokenType = 'color') {
  return setTestToken(tokens, setId, path, {
    name: path,
    type,
    value: { type, source: type === 'color' ? '#000000ff' : '16' },
  });
}
function theme(
  tokens: TokenStore,
  id: string,
  sets: Record<string, TokenSetStatus>,
) {
  tokens.addTokenTheme({
    id,
    name: id,
    groupId: 'mode',
    sets: Object.entries(sets).map(([setId, status]) => ({ setId, status })),
  });
}
function rowsFor(tokens: TokenStore, themeIds: readonly string[]) {
  tokens.addTokenThemeGroup({ id: 'mode', name: 'Mode', themeIds: [...themeIds] });
  const orderedSets = tokens
    .getSetOrder()
    .map((id) => tokens.getSet(id)!)
    .filter(Boolean);
  const snapshots = themeIds.map((themeId) => ({
    themeId,
    flatContext: tokens.getResolutionSnapshot({
      themeOverrides: { mode: themeId },
    }).flatContext,
  }));
  return deriveThemeColumnRows({ orderedSets, snapshots });
}

describe('themeColumnsFor', () => {
  it('lists the group’s live Themes in group order', () => {
    const themes = new Map([
      ['t-dark', { id: 't-dark', name: 'Dark', groupId: 'mode', sets: [] }],
      ['t-light', { id: 't-light', name: 'Light', groupId: 'mode', sets: [] }],
    ]);
    expect(
      themeColumnsFor(
        { id: 'mode', name: 'Mode', themeIds: ['t-light', 'gone', 't-dark'] },
        themes,
      ),
    ).toEqual([
      { themeId: 't-light', name: 'Light' },
      { themeId: 't-dark', name: 'Dark' },
    ]);
  });
});

describe('deriveThemeColumnRows', () => {
  it('names the Set that wins the cascade under each Theme', () => {
    const tokens = store();
    put(tokens, 'core', 'space.md', 'spacing');
    put(tokens, 'light', 'bg');
    put(tokens, 'dark', 'bg');
    theme(tokens, 'light', { core: 'enabled', light: 'enabled', dark: 'disabled' });
    theme(tokens, 'dark', { core: 'enabled', light: 'disabled', dark: 'enabled' });
    const rows = rowsFor(tokens, ['light', 'dark']);
    const bg = rows.find((row) => row.path === 'bg')!;
    expect(bg.suppliers.map((supplier) => supplier?.setId)).toEqual(['light', 'dark']);
    expect(bg.suppliers[1]?.setName).toBe('dark-set');
    const space = rows.find((row) => row.path === 'space.md')!;
    expect(space.suppliers.map((supplier) => supplier?.setId)).toEqual(['core', 'core']);
  });

  it('supplies from reference-only Sets', () => {
    const tokens = store();
    const id = put(tokens, 'light', 'bg');
    theme(tokens, 't', { light: 'reference-only' });
    const [row] = rowsFor(tokens, ['t']);
    expect(row!.suppliers[0]).toEqual({ setId: 'light', setName: 'light-set', tokenId: id });
  });

  it('never supplies from a disabled Set', () => {
    const tokens = store();
    put(tokens, 'light', 'bg');
    put(tokens, 'dark', 'bg');
    theme(tokens, 't', { light: 'enabled', dark: 'disabled' });
    const [row] = rowsFor(tokens, ['t']);
    expect(row!.suppliers[0]?.setId).toBe('light');
  });

  it('has no supplier where a Theme does not define the path', () => {
    const tokens = store();
    put(tokens, 'light', 'bg');
    theme(tokens, 'a', { light: 'enabled' });
    theme(tokens, 'b', { light: 'disabled' });
    const rows = rowsFor(tokens, ['a', 'b']);
    expect(rows[0]!.suppliers).toEqual([
      expect.objectContaining({ setId: 'light' }),
      null,
    ]);
  });

  it('has no row where the context drops a path its winning Set holds twice', () => {
    const tokens = store();
    put(tokens, 'light', 'bg');
    put(tokens, 'dark', 'bg');
    // A rename preview lands a second `dark` record on `bg`: the winning Set
    // now holds the path twice, so the engine drops it from the context.
    const fg = put(tokens, 'dark', 'fg');
    const canonical = tokens.getToken(fg) as MaterializedToken;
    tokens
      .getPreviewStore()
      .forOwner(Symbol('rename'))
      .set({ ...canonical, path: 'bg', name: 'bg' });
    theme(tokens, 'a', { light: 'enabled', dark: 'enabled' });
    const rows = rowsFor(tokens, ['a']);
    expect(
      tokens.getResolutionSnapshot({ themeOverrides: { mode: 'a' } }).flatContext.has('bg'),
    ).toBe(false);
    expect(rows).toEqual([]);
  });

  it('follows a live rename preview: the row moves with its supplier', () => {
    const tokens = store();
    const id = put(tokens, 'light', 'bg');
    theme(tokens, 'a', { light: 'enabled' });
    const canonical = tokens.getToken(id) as MaterializedToken;
    tokens
      .getPreviewStore()
      .forOwner(Symbol('rename'))
      .set({ ...canonical, path: 'surface.bg', name: 'surface.bg' });
    const rows = rowsFor(tokens, ['a']);
    expect(rows.map((row) => row.path)).toEqual(['surface.bg']);
    expect(rows[0]!.suppliers).toEqual([
      { setId: 'light', setName: 'light-set', tokenId: id },
    ]);
  });

  it('orders rows by registry type, then root-first path order', () => {
    const tokens = store();
    put(tokens, 'core', 'space.md', 'spacing');
    put(tokens, 'light', 'bg');
    theme(tokens, 'a', { core: 'enabled', light: 'enabled' });
    expect(rowsFor(tokens, ['a']).map((row) => `${row.type}:${row.path}`)).toEqual([
      'color:bg',
      'spacing:space.md',
    ]);
  });
});

describe('sameAsFirst', () => {
  it('marks equal cells against the first Theme only', () => {
    expect(sameAsFirst(['#fff', '#fff', '#000', '#fff'])).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });
  it('never marks unresolved or missing cells equal', () => {
    expect(sameAsFirst([null, null])).toEqual([false, false]);
    expect(sameAsFirst(['16', null])).toEqual([false, false]);
  });
});
