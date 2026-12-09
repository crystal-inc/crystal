import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { TokenStore } from '../../../src/tokens/TokenStore';
import { resolveFromContext } from '../../../src/tokens/resolution';
import type { Token, TokenId } from '../../../src/tokens/types';

function numberToken(name: string, source: string): Token {
  return { name, type: 'number', value: { type: 'number', source } };
}

function openStore(doc = new Y.Doc()): {
  readonly doc: Y.Doc;
  readonly store: TokenStore;
} {
  return {
    doc,
    store: new TokenStore(
      doc,
      doc.getMap<Y.Map<unknown>>('tokenSets'),
      doc.getMap<Y.Map<unknown>>('themes'),
      doc.getMap<Y.Map<unknown>>('themeGroups'),
      doc.getMap<string>('activeThemes'),
      doc.getMap<string>('tokenSetStatuses'),
      Symbol('resolution-test'),
    ),
  };
}

function fork(source: Y.Doc): {
  readonly doc: Y.Doc;
  readonly store: TokenStore;
} {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));
  return openStore(doc);
}

describe('total token resolution result', () => {
  it('distinguishes Resolved, Missing, Cycle, and Invalid', () => {
    const context = new Map<string, Token>([
      ['value', numberToken('value', '12')],
      ['cycle.a', numberToken('cycle.a', '{cycle.b}')],
      ['cycle.b', numberToken('cycle.b', '{cycle.a}')],
      ['invalid', numberToken('invalid', 'not + valid')],
    ]);

    expect(resolveFromContext('value', context)).toEqual({
      kind: 'Resolved',
      value: 12,
    });
    expect(resolveFromContext('missing', context)).toEqual({
      kind: 'Missing',
      path: 'missing',
    });
    expect(resolveFromContext('cycle.a', context)).toMatchObject({
      kind: 'Cycle',
      path: 'cycle.a',
    });
    expect(resolveFromContext('invalid', context)).toMatchObject({
      kind: 'Invalid',
      path: 'invalid',
    });
  });

  it('returns Conflict for an active path with two offline-created IDs', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Set', tokens: {} });
    const left = fork(baseline.doc);
    const right = fork(baseline.doc);

    left.store.setToken('set', 'left-id' as TokenId, {
      path: 'shared',
      ...numberToken('shared', '1'),
    });
    right.store.setToken('set', 'right-id' as TokenId, {
      path: 'shared',
      ...numberToken('shared', '2'),
    });
    Y.applyUpdate(left.doc, Y.encodeStateAsUpdate(right.doc));

    expect(left.store.resolve('shared')).toEqual({
      kind: 'Conflict',
      path: 'shared',
      conflictingIds: ['left-id', 'right-id'],
    });
    expect(left.store.getFlatContext().has('shared')).toBe(false);
  });

  it('publishes immutable result records and diagnostic arrays', () => {
    const resolved = resolveFromContext(
      'color',
      new Map([
        [
          'color',
          {
            name: 'color',
            type: 'color',
            value: { type: 'color', source: '#ff0000' },
          } as Token,
        ],
      ]),
    );
    const cycle = resolveFromContext(
      'a',
      new Map([
        ['a', numberToken('a', '{b}')],
        ['b', numberToken('b', '{a}')],
      ]),
    );
    const ownedByCaller = ['external-id' as TokenId];
    const conflict = resolveFromContext('conflict', {
      lookup: (path) => ({
        kind: 'Conflict',
        path,
        conflictingIds: ownedByCaller,
      }),
    });

    expect(Object.isFrozen(resolved)).toBe(true);
    expect(
      resolved.kind === 'Resolved' && Object.isFrozen(resolved.value),
    ).toBe(true);
    expect(Object.isFrozen(cycle)).toBe(true);
    expect(cycle.kind === 'Cycle' && Object.isFrozen(cycle.cycle)).toBe(true);
    expect(
      conflict.kind === 'Conflict' && Object.isFrozen(conflict.conflictingIds),
    ).toBe(true);
    expect(Object.isFrozen(ownedByCaller)).toBe(false);
  });
});
