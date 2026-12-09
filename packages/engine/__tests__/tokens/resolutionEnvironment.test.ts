import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  diffTokenResolutionEnvironments,
  TokenPreviewStore,
  TokenStore,
  type MaterializedToken,
  type TokenId,
} from '../../src/tokens';

function numberToken(
  setId: string,
  path: string,
  source: string,
): MaterializedToken {
  return {
    id: `${setId}-${path}` as TokenId,
    setId,
    path,
    name: path,
    type: 'number',
    value: { type: 'number', source },
  };
}

function createStore(previews = new TokenPreviewStore()) {
  const doc = new Y.Doc();
  const store = new TokenStore(
    doc,
    doc.getMap('tokenSets'),
    doc.getMap('themes'),
    doc.getMap('themeGroups'),
    doc.getMap('activeThemes'),
    doc.getMap('tokenSetStatuses'),
    Symbol('test-origin'),
    { previewStore: previews },
  );
  for (const setId of ['base', 'brand', 'other'])
    store.addSet({ id: setId, name: setId, tokens: {} });
  const put = (setId: string, path: string, source: string) => {
    const token = numberToken(setId, path, source);
    store.setToken(setId, token.id, token);
  };
  put('base', 'shared', '1');
  put('brand', 'shared', '2');
  put('base', 'only-base', '3');
  put('other', 'only-other', '4');
  return { store, put };
}

function changeOf(store: TokenStore, edit: () => void) {
  const before = store.captureResolutionEnvironment();
  edit();
  return diffTokenResolutionEnvironments(
    before,
    store.captureResolutionEnvironment(),
  );
}

describe('diffTokenResolutionEnvironments', () => {
  it('names only the edited path', () => {
    const { store, put } = createStore();
    expect(changeOf(store, () => put('base', 'only-base', '9'))).toEqual({
      kind: 'paths',
      paths: new Set(['only-base']),
    });
  });

  it('names the paths shared by Sets whose relative order changed, not every path they hold', () => {
    const { store } = createStore();
    expect(
      changeOf(store, () => store.reorderSets(['other', 'base', 'brand'])),
    ).toEqual({
      kind: 'paths',
      paths: new Set(),
    });
    expect(
      changeOf(store, () => store.reorderSets(['brand', 'base', 'other'])),
    ).toEqual({
      kind: 'paths',
      paths: new Set(['shared']),
    });
  });

  it('names every path of a Set whose status changed', () => {
    const { store } = createStore();
    expect(
      changeOf(store, () => store.setTokenSetStatus('base', 'reference-only')),
    ).toEqual({
      kind: 'paths',
      paths: new Set(['shared', 'only-base']),
    });
  });

  it('names the Sets a Theme switch gives a different status', () => {
    const { store } = createStore();
    store.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['light', 'dark'],
    });
    store.addTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [
        { setId: 'base', status: 'enabled' },
        { setId: 'other', status: 'enabled' },
      ],
    });
    store.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [
        { setId: 'brand', status: 'enabled' },
        { setId: 'other', status: 'enabled' },
      ],
    });
    store.setActiveTokenTheme('scheme', 'light');
    expect(
      changeOf(store, () => store.setActiveTokenTheme('scheme', 'dark')),
    ).toEqual({
      kind: 'paths',
      paths: new Set(['shared', 'only-base']),
    });
  });

  it('answers every path when the base font size changes', () => {
    const { store } = createStore();
    expect(changeOf(store, () => store.setBaseFontSize(20))).toEqual({
      kind: 'all',
    });
  });

  it('names a Theme whose validity changed while no active Theme is it, instead of every path', () => {
    const { store } = createStore();
    expect(
      changeOf(store, () => {
        store.addTokenThemeGroup({
          id: 'scheme',
          name: 'Scheme',
          themeIds: [],
        });
        store.addTokenTheme({
          id: 'light',
          name: 'Light',
          groupId: 'scheme',
          sets: [],
        });
        store.updateTokenThemeGroup('scheme', { themeIds: ['light'] });
      }),
    ).toEqual({
      kind: 'paths',
      paths: new Set(),
      themes: [{ groupId: 'scheme', themeId: 'light' }],
    });
    store.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });
    store.setActiveTokenTheme('scheme', 'light');
    // An inactive Theme joining the Group moves only the nodes that name it.
    expect(
      changeOf(store, () =>
        store.updateTokenThemeGroup('scheme', { themeIds: ['light', 'dark'] }),
      ),
    ).toEqual({
      kind: 'paths',
      paths: new Set(),
      themes: [{ groupId: 'scheme', themeId: 'dark' }],
    });
  });

  it('names every Group pair of an inactive Theme two Groups list when its entries change', () => {
    const { store } = createStore();
    store.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['light', 'dark'],
    });
    store.addTokenThemeGroup({
      id: 'brand',
      name: 'Brand',
      themeIds: ['dark'],
    });
    store.addTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [],
    });
    store.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });
    store.setActiveTokenTheme('scheme', 'light');
    expect(
      changeOf(store, () =>
        store.updateTokenTheme('dark', {
          sets: [{ setId: 'base', status: 'enabled' }],
        }),
      ),
    ).toEqual({
      kind: 'paths',
      paths: new Set(),
      themes: [
        { groupId: 'scheme', themeId: 'dark' },
        { groupId: 'brand', themeId: 'dark' },
      ],
    });
  });

  it('answers every path when the validity of an active Theme changes', () => {
    const { store } = createStore();
    store.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['light'],
    });
    store.addTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [],
    });
    store.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });
    store.setActiveTokenTheme('scheme', 'light');
    expect(
      changeOf(store, () =>
        store.updateTokenThemeGroup('scheme', { themeIds: [] }),
      ),
    ).toEqual({ kind: 'all' });
  });
});

describe('getAffectedTokenPaths under drafts', () => {
  it('follows the canonical references of a Token whose draft the lens excludes', () => {
    const previews = new TokenPreviewStore();
    const { store, put } = createStore(previews);
    put('other', 'only-other', '{only-base} + 1');
    const owner = Symbol('gesture');
    previews.forOwner(owner).set(numberToken('other', 'only-other', '5'));
    expect(store.getAffectedTokenPaths(['only-base'])).not.toContain(
      'only-other',
    );
    expect(
      store.getAffectedTokenPaths(['only-base'], {
        excludePreviewOwner: owner,
      }),
    ).toContain('only-other');
  });
});
