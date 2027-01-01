/**
 * A store kept up to date through any edits answers what a store opened on the
 * same document answers, order included.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { TokenStore } from '../../../src/tokens/TokenStore';

const SETS = ['a', 'b', 'c'] as const;
const PATHS = ['p1', 'p2', 'p3', 'p4'] as const;

const setId = fc.constantFrom(...SETS);
const token = fc.integer({ min: 0, max: 6 }).map((id) => `t${id}`);
const path = fc.constantFrom(...PATHS);
const status = fc.constantFrom('enabled', 'reference-only', 'disabled');

const write = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('put'),
      token,
      setId,
      path,
      value: fc.nat(9),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant('rename'), token, path }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('move'), token, setId }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('remove'), token }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('nested-put'),
      token,
      setId,
      path,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('nested-remove'), token, setId }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('set-remove'), setId }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('set-add'), setId }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('status'), setId, status }),
  },
);
type Write = typeof write extends fc.Arbitrary<infer T> ? T : never;

const step = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('edit'),
      peer: fc.nat(1),
      writes: fc.array(write, { minLength: 1, maxLength: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('undo'), peer: fc.nat(1) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('redo'), peer: fc.nat(1) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('sync'), peer: fc.nat(1) }),
  },
);

function openStore(ydoc: Y.Doc) {
  return new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    'user',
  );
}

function addSet(ydoc: Y.Doc, id: string) {
  const set = new Y.Map<unknown>();
  set.set('sys:id', id);
  set.set('sys:name', id);
  set.set('sys:index', `${id}0`);
  set.set('tokens', new Y.Map());
  ydoc.getMap('tokenSets').set(id, set);
}

function record(fields: Record<string, unknown>) {
  const yToken = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(fields)) yToken.set(key, value);
  return yToken;
}

function apply(ydoc: Y.Doc, edit: Write) {
  const flat = ydoc.getMap<Y.Map<unknown>>('tokens');
  const sets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const value = (source: number) => ({
    type: 'dimension',
    source: `${source}px`,
  });
  const nested = (id: string) =>
    sets.get(id)?.get('tokens') as Y.Map<Y.Map<unknown>> | undefined;
  switch (edit.kind) {
    case 'put': {
      const {
        token: id,
        setId: owner,
        path: at,
        value: source,
      } = edit as Extract<Write, { value: number }>;
      const current = flat.get(id);
      if (current) {
        current.set('setId', owner);
        current.set('path', at);
        current.set('value', value(source));
      } else
        flat.set(
          id,
          record({
            setId: owner,
            path: at,
            type: 'dimension',
            value: value(source),
          }),
        );
      return;
    }
    case 'rename': {
      const { token: id, path: at } = edit as { token: string; path: string };
      flat.get(id)?.set('path', at);
      return;
    }
    case 'move': {
      const { token: id, setId: to } = edit as { token: string; setId: string };
      flat.get(id)?.set('setId', to);
      return;
    }
    case 'remove':
      flat.delete((edit as { token: string }).token);
      return;
    case 'nested-put': {
      const {
        token: id,
        setId: owner,
        path: at,
      } = edit as {
        token: string;
        setId: string;
        path: string;
      };
      nested(owner)?.set(
        id,
        record({ path: at, type: 'dimension', value: value(1) }),
      );
      return;
    }
    case 'nested-remove': {
      const { token: id, setId: owner } = edit as {
        token: string;
        setId: string;
      };
      nested(owner)?.delete(id);
      return;
    }
    case 'set-remove':
      sets.delete((edit as { setId: string }).setId);
      return;
    case 'set-add': {
      const { setId: id } = edit as { setId: string };
      if (!sets.has(id)) addSet(ydoc, id);
      return;
    }
    case 'status': {
      const { setId: id, status: next } = edit as {
        setId: string;
        status: string;
      };
      ydoc.getMap('tokenSetStatuses').set(id, next);
    }
  }
}

function answers(store: TokenStore) {
  return {
    context: [...store.getFlatContext()],
    enabled: [...store.getEnabledPaths()],
    sets: SETS.map((id) => [...(store.getSet(id)?.tokens ?? [])]),
  };
}

const everyTokenIsWhole = (ydoc: Y.Doc) =>
  [...ydoc.getMap<Y.Map<unknown>>('tokens').values()].every((yToken) =>
    ['setId', 'path', 'type', 'value'].every((field) => yToken.has(field)),
  );

describe('Token order', () => {
  it('never depends on when the store was opened or read', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 25 }), (steps) => {
        const first = new Y.Doc();
        first.clientID = 1;
        first.transact(() => SETS.forEach((id) => addSet(first, id)));
        const second = new Y.Doc();
        second.clientID = 2;
        Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
        const peers = [first, second].map((ydoc) => ({
          ydoc,
          read: openStore(ydoc),
          unread: openStore(ydoc),
          undo: new Y.UndoManager(
            [ydoc.getMap('tokens'), ydoc.getMap('tokenSets')],
            { trackedOrigins: new Set(['user']), captureTimeout: 0 },
          ),
        }));
        for (const each of peers) answers(each.read);
        for (const next of steps) {
          const peer = peers[next.peer]!;
          try {
            if (next.kind === 'edit')
              peer.ydoc.transact(() => {
                for (const edit of (next as { writes: Write[] }).writes)
                  apply(peer.ydoc, edit);
              }, 'user');
            else if (next.kind === 'undo') peer.undo.undo();
            else if (next.kind === 'redo') peer.undo.redo();
            else
              Y.applyUpdate(
                peer.ydoc,
                Y.encodeStateAsUpdate(peers[1 - next.peer]!.ydoc),
                'remote',
              );
          } catch (error) {
            // Yjs can undo a field both peers wrote down to nothing, which no
            // store opens; that is not what this property is about.
            fc.pre(everyTokenIsWhole(peer.ydoc));
            throw error;
          }
          const reopened = openStore(peer.ydoc);
          expect(answers(peer.read)).toEqual(answers(reopened));
          reopened.destroy();
        }
        for (const { read, unread } of peers)
          expect(answers(unread)).toEqual(answers(read));
      }),
      { numRuns: 200 },
    );
  });
});
