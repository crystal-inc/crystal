import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  parseTokenId,
  TokenStore,
  type TokenStoreChange,
} from '../../src/tokens';

const ORIGIN = Symbol('token-event-test');

function freshStore() {
  const ydoc = new Y.Doc();
  const store = new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    ORIGIN,
  );
  return { store };
}

function setNumber(
  store: TokenStore,
  rawId: string,
  path: string,
  source: string,
): void {
  const tokenId = parseTokenId(rawId);
  expect(
    store.setToken('set', tokenId, {
      id: tokenId,
      setId: 'set',
      path,
      name: path,
      type: 'number',
      value: { type: 'number', source },
    }),
  ).toEqual({ ok: true });
}

describe('TokenStore change events', () => {
  it('reports one precise token change and its reverse-transitive affected paths', () => {
    const { store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', tokens: {} });
    setNumber(store, 'primitive-id', 'primitive', '4');
    setNumber(store, 'semantic-id', 'semantic', '{primitive} * 2');
    setNumber(store, 'component-id', 'component', '{semantic} + 1');
    const listener = vi.fn<(change: TokenStoreChange) => void>();
    store.subscribe(listener);

    setNumber(store, 'primitive-id', 'primitive', '8');

    expect(listener).toHaveBeenCalledTimes(1);
    const change = listener.mock.calls[0]![0];
    expect(change.tokenChanges).toEqual([
      {
        kind: 'changed',
        tokenId: parseTokenId('primitive-id'),
        previousSetId: 'set',
        previousPath: 'primitive',
        setId: 'set',
        path: 'primitive',
      },
    ]);
    expect(change.changedSetIds).toEqual(['set']);
    expect(change.affectedPaths).toEqual([
      'primitive',
      'semantic',
      'component',
    ]);
    expect(change.resolutionContextChanged).toBe(false);
    expect(change.origins).toEqual([ORIGIN]);
    expect(Object.isFrozen(change)).toBe(true);
    expect(Object.isFrozen(change.tokenChanges)).toBe(true);
    expect(Object.isFrozen(change.affectedPaths)).toBe(true);
  });

  it('reports an active Theme context change without overwriting manual Set statuses', () => {
    const { store } = freshStore();
    store.addSet({ id: 'light-set', name: 'Light', tokens: {} });
    store.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
    store.addTokenTheme({
      id: 'light-mode',
      name: 'Light',
      groupId: 'Theme',
      sets: [
        { setId: 'light-set', status: 'enabled' },
        { setId: 'dark-set', status: 'disabled' },
      ],
    });
    store.addTokenTheme({
      id: 'dark-mode',
      name: 'Dark',
      groupId: 'Theme',
      sets: [
        { setId: 'light-set', status: 'disabled' },
        { setId: 'dark-set', status: 'enabled' },
      ],
    });
    store.addTokenThemeGroup({
      id: 'theme',
      name: 'Theme',
      themeIds: ['light-mode', 'dark-mode'],
    });
    store.setActiveTokenTheme('theme', 'light-mode');
    const changes: TokenStoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    store.setActiveTokenTheme('theme', 'dark-mode');

    expect(changes.flatMap((change) => change.activeTokenThemeChanges)).toEqual(
      [
        {
          themeGroupId: 'theme',
          previousTokenThemeId: 'light-mode',
          themeId: 'dark-mode',
        },
      ],
    );
    expect(changes.flatMap((change) => change.changedSetStatusIds)).toEqual([]);
    expect(changes.every((change) => change.resolutionContextChanged)).toBe(
      true,
    );
    expect(changes.flatMap((change) => change.tokenChanges)).toEqual([]);
  });

  it('coalesces a full import into one deterministic summary event', () => {
    const { store } = freshStore();
    const listener = vi.fn<(change: TokenStoreChange) => void>();
    store.subscribe(listener);

    store.applyImportPlan({
      baseFontSize: 18,
      sets: [
        {
          id: 'set',
          name: 'Set',
          tokens: {
            imported: {
              id: parseTokenId('imported'),
              setId: 'set',
              path: 'imported',
              name: 'imported',
              type: 'number',
              value: { type: 'number', source: '2' },
            },
          },
        },
      ],
      themes: [],
      themeGroups: [],
      activeThemes: new Map(),
      setStatuses: new Map(),
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0]).toMatchObject({
      changedSetIds: ['set'],
      baseFontSizeChanged: true,
      affectedPaths: ['imported'],
      resolutionContextChanged: true,
    });
  });
});
