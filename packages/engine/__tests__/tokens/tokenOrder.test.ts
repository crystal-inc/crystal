/**
 * A Token keeps its place in the list whatever is written to it, and the order
 * never depends on when the store was first read.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { TokenStore } from '../../src/tokens/TokenStore';
import { parseTokenId } from '../../src/tokens/identity';

function openStore(ydoc = new Y.Doc()) {
  const store = new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    'user',
  );
  return { ydoc, store };
}

function put(store: TokenStore, id: string, path: string, source = '1px') {
  const tokenId = parseTokenId(id);
  const written = store.setToken('s', tokenId, {
    id: tokenId,
    setId: 's',
    path,
    name: path,
    type: 'dimension',
    value: { type: 'dimension', source },
  });
  expect(written.ok).toBe(true);
}

function seeded() {
  const opened = openStore();
  opened.store.addSet({ id: 's', name: 'Set', tokens: {} });
  put(opened.store, '1', 'small');
  put(opened.store, '2', 'medium');
  put(opened.store, '3', 'large');
  return opened;
}

const paths = (store: TokenStore) => [...store.getFlatContext().keys()];

const EDITS: readonly {
  readonly name: string;
  readonly edit: (store: TokenStore) => void;
  readonly after: readonly string[];
}[] = [
  {
    name: 'a value change',
    edit: (store) => put(store, '1', 'small', '9px'),
    after: ['small', 'medium', 'large'],
  },
  {
    name: 'a rename',
    edit: (store) => void store.renameToken(parseTokenId('1'), 'small', 'tiny'),
    after: ['tiny', 'medium', 'large'],
  },
  {
    name: 'a removal',
    edit: (store) => void store.removeToken(parseTokenId('2')),
    after: ['small', 'large'],
  },
  {
    name: 'an addition',
    edit: (store) => put(store, '0', 'huge'),
    after: ['small', 'medium', 'large', 'huge'],
  },
];

describe('Token order', () => {
  it.each(EDITS)(
    'is the same after $name whether or not the store was read before it',
    ({ edit, after }) => {
      const read = seeded();
      expect(paths(read.store)).toEqual(['small', 'medium', 'large']);
      const unread = seeded();
      edit(read.store);
      edit(unread.store);
      expect(paths(read.store)).toEqual(after);
      expect(paths(unread.store)).toEqual(after);
      expect([...read.store.getEnabledPaths()]).toEqual(after);
    },
  );

  it.each(EDITS)('is the same after a remote writer makes $name', (row) => {
    const local = seeded();
    const peer = openStore();
    Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(local.ydoc));
    expect(paths(peer.store)).toEqual(['small', 'medium', 'large']);
    row.edit(local.store);
    Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(local.ydoc), 'remote');
    expect(paths(peer.store)).toEqual(row.after);
  });

  it.each(EDITS)('comes back when $name is undone and redone', (row) => {
    const { ydoc, store } = seeded();
    const undo = new Y.UndoManager(ydoc.getMap('tokens'), {
      trackedOrigins: new Set(['user']),
    });
    paths(store);
    row.edit(store);
    undo.undo();
    expect(paths(store)).toEqual(['small', 'medium', 'large']);
    expect([...store.getSet('s')!.tokens.keys()]).toEqual(['1', '2', '3']);
    undo.redo();
    expect(paths(store)).toEqual(row.after);
  });

  it('answers the same enabled paths object after a value change only', () => {
    const { store } = seeded();
    const enabled = store.getEnabledPaths();
    put(store, '1', 'small', '9px');
    expect(store.getEnabledPaths()).toBe(enabled);
    store.renameToken(parseTokenId('1'), 'small', 'tiny');
    expect([...store.getEnabledPaths()]).toEqual(['tiny', 'medium', 'large']);
    expect([...enabled]).toEqual(['small', 'medium', 'large']);
  });

  it("swaps two Tokens that take each other's names at once", () => {
    const { ydoc, store } = seeded();
    paths(store);
    const tokens = ydoc.getMap<Y.Map<unknown>>('tokens');
    ydoc.transact(() => {
      tokens.get('1')!.set('path', 'large');
      tokens.get('3')!.set('path', 'small');
    });
    expect(paths(store)).toEqual(['large', 'medium', 'small']);
    expect([...store.getEnabledPaths()]).toEqual(['large', 'medium', 'small']);
  });

  it('follows the Sets when one transaction edits a Token and removes a Set', () => {
    const { ydoc, store } = seeded();
    store.addSet({ id: 'z', name: 'Last', tokens: {} });
    const tokens = ydoc.getMap<Y.Map<unknown>>('tokens');
    ydoc.transact(() => {
      tokens.get('1')!.set('setId', 'z');
      tokens.get('2')!.set('setId', 'z');
    });
    expect(paths(store)).toEqual(['large', 'small', 'medium']);
    ydoc.transact(() => {
      tokens.get('1')!.set('path', 'tiny');
      ydoc.getMap('tokenSets').delete('s');
    });
    expect(paths(store)).toEqual(['tiny', 'medium']);
  });

  it('keeps a changed Token of a file written before Tokens were flat in its place', () => {
    const { ydoc, store } = openStore();
    ydoc.transact(() => {
      const set = new Y.Map<unknown>();
      const nested = new Y.Map<unknown>();
      set.set('sys:id', 's');
      set.set('sys:name', 'Set');
      set.set('sys:index', 'a0');
      set.set('tokens', nested);
      for (const [id, path] of [
        ['1', 'small'],
        ['2', 'medium'],
      ] as const) {
        const token = new Y.Map<unknown>();
        token.set('path', path);
        token.set('type', 'dimension');
        token.set('value', { type: 'dimension', source: '1px' });
        nested.set(id, token);
      }
      ydoc.getMap('tokenSets').set('s', set);
    });
    put(store, '3', 'large');
    expect(paths(store)).toEqual(['small', 'medium', 'large']);
    put(store, '1', 'small', '9px');
    store.renameToken(parseTokenId('2'), 'medium', 'mid');
    expect(paths(store)).toEqual(['small', 'mid', 'large']);
  });
});
