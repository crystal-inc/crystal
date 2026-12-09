import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import * as Y from 'yjs';
import { TokenStore } from '../../../src/tokens/TokenStore';
import type { TokenSetStatus, Token, TokenId } from '../../../src/tokens/types';

function freshStore() {
  const ydoc = new Y.Doc();
  return new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    Symbol('token-set-cascade-test'),
  );
}

function token(kind: 'number' | 'text', source: string): Token {
  return kind === 'number'
    ? { name: 'shared.path', type: 'number', value: { type: 'number', source } }
    : {
        name: 'shared.path',
        type: 'fontFamily',
        value: { type: 'fontFamily', source },
      };
}

const statusArb = fc.constantFrom<TokenSetStatus>(
  'enabled',
  'reference-only',
  'disabled',
);

it.prop([
  fc.shuffledSubarray(['a', 'b', 'c'], { minLength: 3, maxLength: 3 }),
  fc.tuple(statusArb, statusArb, statusArb),
  fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()),
])(
  'uses the last participating Set as the whole Token definition for every order, status, and type',
  (order, statuses, stringKinds) => {
    const store = freshStore();
    const ids = ['a', 'b', 'c'] as const;
    for (const [index, id] of ids.entries()) {
      store.addSet({ id, name: id.toUpperCase(), tokens: {} });
      const tokenId = `token-${id}` as TokenId;
      const kind = stringKinds[index] ? 'text' : 'number';
      expect(
        store.setToken(id, tokenId, {
          ...token(kind, String(index + 1)),
          id: tokenId,
          setId: id,
          path: 'shared.path',
        }),
      ).toMatchObject({ ok: true });
      store.setTokenSetStatus(id, statuses[index]!);
    }
    expect(store.reorderSets(order)).toEqual({ ok: true });

    const winner = [...order]
      .reverse()
      .find(
        (id) =>
          statuses[ids.indexOf(id as (typeof ids)[number])] !== 'disabled',
      );
    const flat = store.getFlatContext().get('shared.path');
    if (!winner) {
      expect(flat).toBeUndefined();
      expect(store.getEnabledPaths().has('shared.path')).toBe(false);
      return;
    }
    const winnerIndex = ids.indexOf(winner as (typeof ids)[number]);
    const winnerStatus = statuses[winnerIndex]!;
    expect(flat).toMatchObject({
      id: `token-${winner}`,
      type: stringKinds[winnerIndex] ? 'fontFamily' : 'number',
    });
    expect(store.getEnabledPaths().has('shared.path')).toBe(
      winnerStatus === 'enabled',
    );
  },
);

describe('Token Set reorder preflight', () => {
  it.each([
    [['a', 'a', 'c'], 'DuplicateSet'],
    [['a', 'b'], 'MissingSet'],
    [['a', 'b', 'foreign'], 'UnknownSet'],
  ] as const)('fails closed for %j', (order, reason) => {
    const store = freshStore();
    store.addSet({ id: 'a', name: 'A', tokens: {} });
    store.addSet({ id: 'b', name: 'B', tokens: {} });
    store.addSet({ id: 'c', name: 'C', tokens: {} });

    expect(store.reorderSets(order)).toMatchObject({ ok: false, reason });
    expect(store.getSetOrder()).toEqual(['a', 'b', 'c']);
  });
});

const tokenPathArb = fc
  .array(fc.constantFrom('alpha', 'beta', 'gamma', 'delta'), {
    minLength: 1,
    maxLength: 4,
  })
  .map((segments) => segments.join('.'));

it.prop([tokenPathArb])(
  'enforces path uniqueness per Set while allowing the same path and a different type across Sets',
  (path) => {
    const store = freshStore();
    store.addSet({ id: 'left', name: 'Left', tokens: {} });
    store.addSet({ id: 'right', name: 'Right', tokens: {} });
    const leftId = 'token-left' as TokenId;
    const rightId = 'token-right' as TokenId;
    const renameId = 'token-rename' as TokenId;

    expect(
      store.setToken('left', leftId, {
        ...token('number', '1'),
        id: leftId,
        setId: 'left',
        path,
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.setToken('right', rightId, {
        ...token('text', 'same path, other type'),
        id: rightId,
        setId: 'right',
        path,
      }),
    ).toMatchObject({ ok: true });

    expect(
      store.setToken('right', 'token-duplicate' as TokenId, {
        ...token('number', '2'),
        id: 'token-duplicate' as TokenId,
        setId: 'right',
        path,
      }),
    ).toMatchObject({ ok: false, reason: 'TokenNameConflict' });
    expect(store.getSet('right')?.tokens.size).toBe(1);

    const otherPath = `${path}.other`;
    expect(
      store.setToken('right', renameId, {
        ...token('number', '3'),
        id: renameId,
        setId: 'right',
        path: otherPath,
      }),
    ).toMatchObject({ ok: true });
    expect(store.renameToken(renameId, otherPath, path)).toMatchObject({
      ok: false,
      reason: 'TokenNameConflict',
    });
    expect(store.getToken(renameId)?.path).toBe(otherPath);

    expect(
      store.moveToken({
        tokenId: leftId,
        expectedSource: { setId: 'left', path },
        destination: { setId: 'right', path },
      }),
    ).toMatchObject({ ok: false, reason: 'TokenNameConflict' });
    expect(store.getToken(leftId)).toMatchObject({ setId: 'left', path });
    expect(store.getToken(rightId)).toMatchObject({
      setId: 'right',
      path,
      type: 'fontFamily',
    });
  },
);
