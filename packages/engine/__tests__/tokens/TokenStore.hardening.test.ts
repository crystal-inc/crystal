import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { TokenStore } from '../../src/tokens/TokenStore';
import { NameOwnershipIndex } from '../../src/tokens/NameOwnershipIndex';
import { PersistedTokenDecodeError } from '../../src/tokens/persistedToken';
import {
  SET_TOKENS,
  TOKENS_ROOT,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  TOKEN_PATH,
  TOKEN_TYPE,
  TOKEN_VALUE,
} from '../../src/tokens/keys';
import {
  type TokenThemeSetConfig,
  type TokenSetStatus,
  type TokenId,
} from '../../src/tokens/types';
import {
  assertWellFormedUtf16,
  TokenDataValidationError,
} from '../../src/tokens/validation';

interface TokenStoreOptions {
  readonly tokenIdGenerator?: () => string;
  readonly onOwnershipIndexRebuild?: (
    domain: 'sets' | 'themes' | 'themeGroups',
    stats?: { readonly tokensVisited: number },
  ) => void;
  readonly onTokenStoreWork?: (stats: {
    readonly shadowTokensDecoded: number;
    readonly ownershipTokensChanged: number;
    readonly pathBucketsVisited: number;
    readonly entityNameBucketsVisited: number;
    readonly conflictBucketsVisited: number;
    readonly flatTokensVisited: number;
  }) => void;
}

function freshStore(options?: TokenStoreOptions) {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const yTokenThemes = ydoc.getMap<Y.Map<unknown>>('themes');
  const yTokenThemeGroups = ydoc.getMap<Y.Map<unknown>>('themeGroups');
  const yActiveTokenThemes = ydoc.getMap<string>('activeThemes');
  const ySetStatuses = ydoc.getMap<string>('tokenSetStatuses');
  const store = Reflect.construct(TokenStore, [
    ydoc,
    ySets,
    yTokenThemes,
    yTokenThemeGroups,
    yActiveTokenThemes,
    ySetStatuses,
    Symbol('test'),
    options,
  ]) as TokenStore;
  // Tokens are flat records in their own root; `ySets[setId].tokens` holds
  // only tokens of documents written before that layout.
  const yTokens = ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT);
  return { ydoc, ySets, yTokens, yTokenThemes, store };
}

function numberToken(id: string, setId: string, path: string, source = '1') {
  return {
    id: id as TokenId,
    setId,
    path,
    name: path,
    type: 'number' as const,
    value: { type: 'number' as const, source },
  };
}

function stateOf(ydoc: Y.Doc): number[] {
  return [...Y.encodeStateAsUpdate(ydoc)];
}

describe('TokenStore canonical preparation', () => {
  it('reports malformed UTF-16 through the stable typed validation boundary', () => {
    expect(() => assertWellFormedUtf16('\uD800', 'token.name')).toThrow(
      expect.objectContaining({
        name: 'TokenDataValidationError',
        code: 'TokenDataValidationFailed',
        failure: expect.objectContaining({
          reason: 'MalformedUtf16',
          field: 'token.name',
        }),
      }),
    );
    try {
      assertWellFormedUtf16('\uD800', 'token.name');
    } catch (error) {
      expect(error).toBeInstanceOf(TokenDataValidationError);
      expect(error).not.toBeInstanceOf(RangeError);
      expect(Object.isFrozen((error as TokenDataValidationError).failure)).toBe(
        true,
      );
    }
  });

  it('fails closed independently for each remote Set, Theme, and Group record', () => {
    const ydoc = new Y.Doc();
    const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
    const yTokenThemes = ydoc.getMap<Y.Map<unknown>>('themes');
    const yTokenThemeGroups = ydoc.getMap<Y.Map<unknown>>('themeGroups');
    const cases = [
      ['set root identity', 'set-id', 'other-id', 'Set', undefined],
      ['set numeric name', 'set-id', 'set-id', 42, undefined],
      ['set missing name', 'set-id', 'set-id', undefined, undefined],
      ['set invalid name', 'set-id', 'set-id', '{bad}', undefined],
      ['mode root identity', 'mode-id', 'other-id', 'Mode', 'Group'],
      ['mode empty name', 'mode-id', 'mode-id', '', 'Group'],
      ['mode empty group', 'mode-id', 'mode-id', 'Mode', ''],
      ['mode malformed group', 'mode-id', 'mode-id', 'Mode', '\uD800'],
      [
        'collection root identity',
        'collection-id',
        'other-id',
        'Collection',
        undefined,
      ],
      [
        'collection numeric name',
        'collection-id',
        'collection-id',
        42,
        undefined,
      ],
      [
        'collection invalid name',
        'collection-id',
        'collection-id',
        'bad/name',
        undefined,
      ],
    ] as const;
    try {
      for (const [label, rootId, embeddedId, name, group] of cases) {
        const record = new Y.Map<unknown>();
        record.set(SYS_ID, embeddedId);
        if (name !== undefined) record.set(SYS_NAME, name);

        let domain = ySets;
        if (label.startsWith('mode')) {
          domain = yTokenThemes;
          record.set('themeGroupId', group);
          record.set('tokenSetStatuses', []);
        } else if (label.startsWith('collection')) {
          domain = yTokenThemeGroups;
          record.set('themeIds', []);
        } else {
          record.set(SET_TOKENS, new Y.Map());
        }
        expect(
          [ySets.size, yTokenThemes.size, yTokenThemeGroups.size],
          label,
        ).toEqual([0, 0, 0]);
        domain.set(rootId, record);

        let caught: unknown;
        let opened: TokenStore | undefined;
        try {
          opened = new TokenStore(
            ydoc,
            ySets,
            yTokenThemes,
            yTokenThemeGroups,
            ydoc.getMap<string>('activeThemes'),
            ydoc.getMap<string>('tokenSetStatuses'),
            Symbol('test'),
          );
        } catch (error) {
          caught = error;
        } finally {
          opened?.destroy();
          domain.delete(rootId);
        }
        expect(caught, label).toMatchObject({
          name: 'TokenDataValidationError',
          code: 'TokenDataValidationFailed',
        });
        const typed = caught as Error & { failure: object };
        expect(typed.cause, label).toBe(typed.failure);
        expect(Object.isFrozen(typed.failure), label).toBe(true);
      }
    } finally {
      ydoc.destroy();
    }
  });

  it('rejects both forged canonical records with unexpected legacy keys', () => {
    const ydoc = new Y.Doc();
    try {
      for (const [rootName, legacyField] of [
        ['tokenSets', 'variables'],
        ['themeGroups', 'modeIds'],
      ] as const) {
        const records = ydoc.getMap<Y.Map<unknown>>(rootName);
        const record = new Y.Map<unknown>();
        record.set(SYS_ID, 'legacy');
        record.set(SYS_NAME, 'Legacy');
        record.set(legacyField, legacyField === 'variables' ? new Y.Map() : []);
        records.set('legacy', record);
        let opened: TokenStore | undefined;
        try {
          expect(() => {
            opened = new TokenStore(
              ydoc,
              ydoc.getMap<Y.Map<unknown>>('tokenSets'),
              ydoc.getMap<Y.Map<unknown>>('themes'),
              ydoc.getMap<Y.Map<unknown>>('themeGroups'),
              ydoc.getMap<string>('activeThemes'),
              ydoc.getMap<string>('tokenSetStatuses'),
              Symbol('test'),
            );
          }, rootName).toThrow(
            expect.objectContaining({
              name: 'TokenDataValidationError',
              code: 'TokenDataValidationFailed',
              failure: expect.objectContaining({ reason: 'InvalidRelation' }),
            }),
          );
        } finally {
          opened?.destroy();
          records.delete('legacy');
        }
      }
    } finally {
      ydoc.destroy();
    }
  });

  it('returns frozen InvalidName results for non-string public names and token paths', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', tokens: {} });
    store.addTokenTheme({
      id: 'mode',
      name: 'Mode',
      groupId: 'Group',
      sets: [],
    });
    store.addTokenThemeGroup({
      id: 'collection',
      name: 'Collection',
      themeIds: ['mode'],
    });

    const actions = [
      () => store.addSet({ id: 'bad-set', name: 42 as never, tokens: {} }),
      () =>
        store.addTokenTheme({
          id: 'bad-mode',
          name: 42 as never,
          groupId: 'Group',
          sets: [],
        }),
      () =>
        store.addTokenThemeGroup({
          id: 'bad-collection',
          name: 42 as never,
          themeIds: [],
        }),
      () => store.updateSet('set', { name: 42 as never }),
      () => store.updateTokenTheme('mode', { name: 42 as never }),
      () => store.updateTokenThemeGroup('collection', { name: 42 as never }),
      () =>
        store.setToken('set', 'token' as TokenId, {
          ...numberToken('token', 'set', 'valid'),
          path: 42 as never,
        }),
    ];

    for (const action of actions) {
      const before = stateOf(ydoc);
      const result = action();
      expect(result).toMatchObject({ ok: false, reason: 'InvalidName' });
      expect(Object.isFrozen(result)).toBe(true);
      expect(stateOf(ydoc)).toEqual(before);
    }
  });

  it('rejects invalid set, mode and collection identities without a write or notification', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    for (const [kind, id, mutate] of [
      [
        'set',
        '',
        (store: TokenStore) =>
          store.addSet({ id: '', name: 'Set', tokens: {} }),
      ],
      [
        'set',
        '\uD800',
        (store: TokenStore) =>
          store.addSet({ id: '\uD800', name: 'Set', tokens: {} }),
      ],
      [
        'mode',
        '',
        (store: TokenStore) =>
          store.addTokenTheme({
            id: '',
            name: 'Mode',
            groupId: 'Group',
            sets: [],
          }),
      ],
      [
        'mode',
        '\uD800',
        (store: TokenStore) =>
          store.addTokenTheme({
            id: '\uD800',
            name: 'Mode',
            groupId: 'Group',
            sets: [],
          }),
      ],
      [
        'collection',
        '',
        (store: TokenStore) =>
          store.addTokenThemeGroup({
            id: '',
            name: 'Collection',
            themeIds: [],
          }),
      ],
      [
        'collection',
        '\uD800',
        (store: TokenStore) =>
          store.addTokenThemeGroup({
            id: '\uD800',
            name: 'Collection',
            themeIds: [],
          }),
      ],
    ] as const) {
      expect(() => mutate(store), `${kind} ${JSON.stringify(id)}`).toThrow(
        expect.objectContaining({ code: 'TokenDataValidationFailed' }),
      );
      expect(stateOf(ydoc)).toEqual(before);
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('rejects invalid token records without a write or notification', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', tokens: {} });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    for (const [field, identity] of [
      ['token.id', { id: 'other' }],
      ['token.setId', { setId: 'other-set' }],
    ] as const) {
      expect(
        () =>
          store.setToken(
            'set',
            'token' as TokenId,
            {
              ...numberToken('token', 'set', 'value'),
              ...identity,
            } as never,
          ),
        field,
      ).toThrow(
        expect.objectContaining({
          code: 'TokenDataValidationFailed',
          failure: expect.objectContaining({ reason: 'IdentityMismatch' }),
        }),
      );
      expect(stateOf(ydoc)).toEqual(before);
      expect(listener).not.toHaveBeenCalled();
    }

    expect(() =>
      store.setToken(
        'set',
        'var-bad' as TokenId,
        numberToken('var-bad', 'set', 'bad', '\uD800'),
      ),
    ).toThrow(PersistedTokenDecodeError);
    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getToken('var-bad' as TokenId)).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();

    const attachedDoc = new Y.Doc();
    const attached = attachedDoc.getMap('attached');
    expect(() =>
      store.setToken('set', 'var-y' as TokenId, {
        ...numberToken('var-y', 'set', 'y'),
        value: { type: 'number', source: attached } as never,
      }),
    ).toThrow(PersistedTokenDecodeError);
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects an applyImportPlan token record-key mismatch before any write', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      store.applyImportPlan({
        sets: [
          {
            id: 'set',
            name: 'Set',
            tokens: { record: numberToken('different', 'set', 'value') },
          },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: new Map(),
        setStatuses: new Map(),
        baseFontSize: 16,
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'TokenDataValidationFailed',
        failure: expect.objectContaining({ reason: 'IdentityMismatch' }),
      }),
    );
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('add and update Theme preserve caller-owned records while persisting owned copies', () => {
    const { ydoc, yTokenThemes, store } = freshStore();
    try {
      const selected: { setId: string; status: TokenSetStatus } = {
        setId: 'set',
        status: 'enabled',
      };
      const mode = {
        id: 'mode',
        name: 'Mode',
        groupId: 'Group',
        sets: [selected],
      };

      store.addTokenTheme(mode);
      selected.status = 'disabled';
      mode.sets.push({ setId: 'other', status: 'reference-only' });

      expect(Object.isFrozen(mode)).toBe(false);
      expect(Object.isFrozen(mode.sets)).toBe(false);
      expect(Object.isFrozen(selected)).toBe(false);
      expect(store.getTokenTheme('mode')?.sets).toEqual([
        { setId: 'set', status: 'enabled' },
      ]);
      expect(yTokenThemes.get('mode')?.get('tokenSetStatuses')).toEqual([
        { tokenSetId: 'set', status: 'enabled' },
      ]);

      store.addTokenTheme({
        id: 'updated',
        name: 'Updated',
        groupId: 'Group',
        sets: [],
      });
      const entry: { setId: string; status: TokenSetStatus } = {
        setId: 'set',
        status: 'reference-only',
      };
      const sets = [entry];
      store.updateTokenTheme('updated', { sets });
      entry.status = 'disabled';
      sets.push({ setId: 'other', status: 'enabled' });

      expect(Object.isFrozen(sets)).toBe(false);
      expect(Object.isFrozen(entry)).toBe(false);
      expect(store.getTokenTheme('updated')?.sets).toEqual([
        { setId: 'set', status: 'reference-only' },
      ]);
      expect(yTokenThemes.get('updated')?.get('tokenSetStatuses')).toEqual([
        { tokenSetId: 'set', status: 'reference-only' },
      ]);
      expect(store.getTokenTheme('mode')?.sets).toEqual([
        { setId: 'set', status: 'enabled' },
      ]);
    } finally {
      store.destroy();
      ydoc.destroy();
    }
  });

  it('rejects invalid and duplicate add-mode set relations before writing', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    for (const [label, sets] of [
      ['invalid status', [{ setId: 'set', status: 'invalid' }]],
      [
        'duplicate set',
        [
          { setId: 'set', status: 'enabled' },
          { setId: 'set', status: 'disabled' },
        ],
      ],
    ] as const) {
      expect(
        () =>
          store.addTokenTheme({
            id: 'mode',
            name: 'Mode',
            groupId: 'Group',
            sets,
          } as never),
        label,
      ).toThrow(expect.objectContaining({ code: 'TokenDataValidationFailed' }));
      expect(stateOf(ydoc)).toEqual(before);
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('rejects invalid sets through update without a write', () => {
    const { ydoc, store } = freshStore();
    store.addTokenTheme({
      id: 'existing',
      name: 'Mode',
      groupId: 'Group',
      sets: [],
    });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.updateTokenTheme('existing', {
        sets: [
          { setId: 'set', status: 'enabled' },
          { setId: 'set', status: 'reference-only' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'TokenDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects duplicate collection relationships through add and update preparation', () => {
    const { ydoc, store } = freshStore();
    store.addTokenThemeGroup({
      id: 'existing',
      name: 'Existing',
      themeIds: [],
    });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.addTokenThemeGroup({
        id: 'collection',
        name: 'Collection',
        themeIds: ['mode', 'mode'],
      }),
    ).toThrow(expect.objectContaining({ code: 'TokenDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
    expect(() =>
      store.updateTokenThemeGroup('existing', {
        themeIds: ['mode', 'mode'],
      }),
    ).toThrow(expect.objectContaining({ code: 'TokenDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects active-mode relationships without a collection member', () => {
    const { ydoc, store } = freshStore();
    store.addTokenTheme({
      id: 'mode',
      name: 'Mode',
      groupId: 'Group',
      sets: [],
    });
    store.addTokenTheme({
      id: 'other-mode',
      name: 'Other',
      groupId: 'Group',
      sets: [],
    });
    store.addTokenThemeGroup({
      id: 'collection',
      name: 'Collection',
      themeIds: ['mode'],
    });
    const before = stateOf(ydoc);

    for (const [label, themeGroupId, themeId] of [
      ['missing collection', 'missing', 'mode'],
      ['missing mode', 'collection', 'missing'],
      ['mode outside collection', 'collection', 'other-mode'],
    ] as const) {
      expect(
        () => store.setActiveTokenTheme(themeGroupId, themeId),
        label,
      ).toThrow(expect.objectContaining({ code: 'TokenDataValidationFailed' }));
      expect(stateOf(ydoc)).toEqual(before);
    }
  });

  it('rejects bad statuses at runtime and on raw persisted reads', () => {
    const { ydoc, store } = freshStore();
    try {
      store.addSet({ id: 'set', name: 'Set', tokens: {} });
      const before = stateOf(ydoc);
      expect(() => store.setTokenSetStatus('set', 'invalid' as never)).toThrow(
        expect.objectContaining({ code: 'TokenDataValidationFailed' }),
      );
      expect(stateOf(ydoc)).toEqual(before);

      const statuses = ydoc.getMap<string>('tokenSetStatuses');
      statuses.set('missing-set', 'invalid');
      expect(() => store.getTokenSetStatus('missing-set')).toThrow(
        expect.objectContaining({
          name: 'TokenDataValidationError',
          code: 'TokenDataValidationFailed',
          failure: expect.objectContaining({ reason: 'InvalidRelation' }),
        }),
      );
    } finally {
      store.destroy();
      ydoc.destroy();
    }
  });

  // Scopes are not part of the Token model. The type no longer admits the
  // field, so this covers the dynamic boundary: a record smuggling one in is
  // written without it rather than carrying it into persistence.
  it('drops unknown and inapplicable scopes fields from the same atomic add', () => {
    const { yTokens, store } = freshStore();
    const listener = vi.fn();
    store.subscribe(listener);

    expect(
      store.addSet({
        id: 'set',
        name: 'Set',
        tokens: {
          unknown: {
            ...numberToken('unknown', 'set', 'unknown'),
            scopes: ['NOT_A_SCOPE'],
          } as never,
          inapplicable: {
            ...numberToken('inapplicable', 'set', 'inapplicable'),
            scopes: ['ALL_FILLS'],
          } as never,
        },
      }),
    ).toEqual({ ok: true, setId: 'set' });

    for (const id of ['unknown', 'inapplicable']) {
      const stored = store.getToken(id as TokenId);
      expect(stored).toMatchObject({
        id,
        setId: 'set',
        path: id,
        type: 'number',
      });
      expect(Object.hasOwn(stored as object, 'scopes')).toBe(false);
      expect(yTokens.get(id)?.has('scopes')).toBe(false);
    }
    expect(listener).toHaveBeenCalledOnce();
  });

  it('keeps valid hostile identity strings such as __proto__ safe', () => {
    const { store } = freshStore();
    expect(store.addSet({ id: '__proto__', name: 'Set', tokens: {} })).toEqual({
      ok: true,
      setId: '__proto__',
    });
    expect(store.getSet('__proto__')?.id).toBe('__proto__');
  });

  it('prepares every addSet token before persisting any set data', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      store.addSet({
        id: 'set',
        name: 'Set',
        tokens: {
          good: numberToken('good', 'set', 'good'),
          bad: {
            ...numberToken('bad', 'set', 'bad'),
            value: {
              type: 'typography',
              parts: { fontSize: 12 },
            } as never,
            type: 'typography',
          },
        },
      }),
    ).toThrow(PersistedTokenDecodeError);

    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getSet('set')).toBeUndefined();
  });

  it('throws typed frozen errors for invalid set preparation', () => {
    const { ydoc, store } = freshStore();
    store.addSet({
      id: 'existing',
      name: 'Existing',
      tokens: { live: numberToken('live', 'existing', 'live') },
    });
    const before = stateOf(ydoc);

    for (const [label, mutate] of [
      [
        'legacy token shape',
        (store: TokenStore) =>
          store.addSet({
            id: 'next',
            name: 'Next',
            tokens: {
              token: {
                ...numberToken('token', 'next', 'path'),
                path: undefined,
              },
            },
          } as never),
      ],
      [
        'already-live token identity',
        (store: TokenStore) =>
          store.addSet({
            id: 'next',
            name: 'Next',
            tokens: { live: numberToken('live', 'next', 'path') },
          }),
      ],
    ] as const) {
      let caught: unknown;
      try {
        mutate(store);
      } catch (error) {
        caught = error;
      }
      expect(caught, label).toMatchObject({
        code: 'TokenSetPreparationFailed',
      });
      const typed = caught as Error & { failure: object };
      expect(typed.cause).toBe(typed.failure);
      expect(Object.isFrozen(typed.failure)).toBe(true);
      expect(stateOf(ydoc)).toEqual(before);
    }
  });

  it('decodes a corrupt duplicate source before persisting a copy', () => {
    const { ydoc, yTokens, store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: { source: numberToken('source', 'set', 'source') },
    });
    expect(() =>
      yTokens.get('source')!.set(TOKEN_VALUE, {
        type: 'number',
        source: '\uD800',
      }),
    ).toThrow(PersistedTokenDecodeError);
    const beforeDuplicate = stateOf(ydoc);

    expect(() =>
      store.duplicateTokenAsNew({
        tokenId: 'source' as TokenId,
        destination: { setId: 'set', path: 'copy' },
      }),
    ).toThrow(PersistedTokenDecodeError);

    expect(stateOf(ydoc)).toEqual(beforeDuplicate);
    expect(yTokens.size).toBe(1);
  });

  it('materializes batch duplicates with fresh nested values at every level', () => {
    const { yTokens, store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: {
        source: {
          id: 'source' as TokenId,
          setId: 'set',
          path: 'source',
          name: 'source',
          type: 'color',
          value: {
            type: 'color',
            source: '#000000',
            modifier: {
              type: 'mix',
              value: '0.5',
              space: 'srgb',
              color: '#ffffff',
            },
          },
        },
      },
    });

    const result = store.duplicateTokensBatch([
      {
        tokenId: 'source' as TokenId,
        destination: { setId: 'set', path: 'copy' },
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const sourceValue = yTokens.get('source')!.get(TOKEN_VALUE) as Record<
      string,
      unknown
    >;
    const copyValue = yTokens
      .get(result.duplicates[0]!.tokenId)!
      .get(TOKEN_VALUE) as Record<string, unknown>;
    expect(copyValue).not.toBe(sourceValue);
    expect(copyValue.modifier).not.toBe(sourceValue.modifier);

    const source = store.getToken('source' as TokenId)!;
    const copy = store.getToken(result.duplicates[0]!.tokenId)!;
    expect(copy).not.toBe(source);
    expect(copy.value).not.toBe(source.value);
    expect((copy.value as { modifier?: object }).modifier).not.toBe(
      (source.value as { modifier?: object }).modifier,
    );
  });
});

describe('TokenStore collision-safe identity allocation', () => {
  it('allocates against the ownership index without enumerating every existing token', () => {
    const { store } = freshStore({ tokenIdGenerator: () => 'new' });
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: { live: numberToken('live', 'set', 'live') },
    });
    const enumerate = vi.spyOn(NameOwnershipIndex.prototype, 'tokenIds');
    try {
      expect(store.allocateTokenIdentities(1)).toEqual(['new']);
      expect(enumerate).not.toHaveBeenCalled();
    } finally {
      enumerate.mockRestore();
    }
  });

  it('retries live and same-plan collisions without overwriting', () => {
    const generated = ['live', 'planned', 'planned', 'second'];
    const { store } = freshStore({
      tokenIdGenerator: () => generated.shift() ?? 'unused',
    });
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: {
        live: numberToken('live', 'set', 'live'),
        first: numberToken('first', 'set', 'first'),
        secondSource: numberToken('secondSource', 'set', 'secondSource'),
      },
    });

    const result = store.duplicateTokensBatch([
      {
        tokenId: 'first' as TokenId,
        destination: { setId: 'set', path: 'first-copy' },
      },
      {
        tokenId: 'secondSource' as TokenId,
        destination: { setId: 'set', path: 'second-copy' },
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      duplicates: [{ tokenId: 'planned' }, { tokenId: 'second' }],
    });
    expect(store.getSet('set')!.tokens.size).toBe(5);
    expect(store.getToken('live' as TokenId)?.path).toBe('live');
  });

  it('fails after 32 colliding attempts without persisting a copy', () => {
    const generator = vi.fn(() => 'live');
    const { ydoc, store } = freshStore({ tokenIdGenerator: generator });
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: {
        live: numberToken('live', 'set', 'live'),
        source: numberToken('source', 'set', 'source'),
      },
    });
    const before = stateOf(ydoc);

    expect(() =>
      store.duplicateTokenAsNew({
        tokenId: 'source' as TokenId,
        destination: { setId: 'set', path: 'copy' },
      }),
    ).toThrow(
      expect.objectContaining({ code: 'TokenIdentityAllocationFailed' }),
    );

    expect(generator).toHaveBeenCalledTimes(32);
    expect(stateOf(ydoc)).toEqual(before);
  });
});

describe('TokenStore immutable ownership views', () => {
  it('publishes path-copy snapshots without changing old or unrelated set identities', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'edited',
      name: 'Edited',
      tokens: { source: numberToken('source', 'edited', 'before') },
    });
    store.addSet({
      id: 'unrelated',
      name: 'Unrelated',
      tokens: { other: numberToken('other', 'unrelated', 'other') },
    });

    const beforeSets = store.getSets();
    const beforeEdited = beforeSets.get('edited')!;
    const beforeUnrelated = beforeSets.get('unrelated')!;
    const beforeTokens = beforeEdited.tokens;

    expect(
      store.setToken('edited', 'source' as TokenId, {
        ...beforeTokens.get('source' as TokenId)!,
        value: { type: 'number', source: '2' },
      }),
    ).toMatchObject({ ok: true });

    const afterSets = store.getSets();
    const afterEdited = afterSets.get('edited')!;
    expect(afterSets).not.toBe(beforeSets);
    expect(afterEdited).not.toBe(beforeEdited);
    expect(afterEdited.tokens).not.toBe(beforeTokens);
    expect(afterSets.get('unrelated')).toBe(beforeUnrelated);
    expect(beforeTokens.get('source' as TokenId)?.value).toEqual({
      type: 'number',
      source: '1',
    });
    expect(afterEdited.tokens.get('source' as TokenId)?.value).toEqual({
      type: 'number',
      source: '2',
    });
  });

  it('changes only the mode, collection, or active-mode snapshot that was edited', () => {
    const { store } = freshStore();
    store.addTokenTheme({
      id: 'mode',
      name: 'Mode',
      groupId: 'Group',
      sets: [],
    });
    store.addTokenThemeGroup({
      id: 'collection',
      name: 'Collection',
      themeIds: ['mode'],
    });

    const initialModes = store.getTokenThemes();
    const initialCollections = store.getTokenThemeGroups();
    const initialActiveModes = store.getActiveTokenThemes();
    store.setActiveTokenTheme('collection', 'mode');
    const activeModes = store.getActiveTokenThemes();
    expect(activeModes).not.toBe(initialActiveModes);
    expect(initialActiveModes.size).toBe(0);
    expect(activeModes.get('collection')).toBe('mode');
    expect(store.getTokenThemes()).toBe(initialModes);
    expect(store.getTokenThemeGroups()).toBe(initialCollections);

    store.updateTokenTheme('mode', { name: 'Renamed mode' });
    const renamedModes = store.getTokenThemes();
    expect(renamedModes).not.toBe(initialModes);
    expect(initialModes.get('mode')?.name).toBe('Mode');
    expect(renamedModes.get('mode')?.name).toBe('Renamed mode');
    expect(store.getTokenThemeGroups()).toBe(initialCollections);
    expect(store.getActiveTokenThemes()).toBe(activeModes);

    store.updateTokenThemeGroup('collection', { name: 'Renamed collection' });
    expect(store.getTokenThemeGroups()).not.toBe(initialCollections);
    expect(store.getTokenThemes()).toBe(renamedModes);
    expect(store.getActiveTokenThemes()).toBe(activeModes);
  });

  it('freezes canonical shadows deeply and never exposes the owning maps', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: { source: numberToken('source', 'set', 'source') },
    });
    store.addTokenTheme({
      id: 'mode',
      name: 'Mode',
      groupId: 'Group',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    store.addTokenThemeGroup({
      id: 'collection',
      name: 'Collection',
      themeIds: ['mode'],
    });
    store.setActiveTokenTheme('collection', 'mode');

    const sets = store.getSets() as Map<string, unknown>;
    const set = store.getSet('set')!;
    const tokens = set.tokens as Map<TokenId, unknown>;
    const source = store.getToken('source' as TokenId)!;
    const mode = store.getTokenTheme('mode')!;
    const collection = store.getTokenThemeGroup('collection')!;

    expect(() => sets.clear()).toThrow();
    expect(
      (sets as unknown as { source?: Map<string, unknown> }).source,
    ).toBeUndefined();
    expect(Reflect.ownKeys(sets)).not.toContain('source');
    expect(() => Object.assign(sets, { source: new Map() })).toThrow();
    expect(() => {
      (set as any).name = 'mutated';
    }).toThrow();
    expect(Object.isFrozen(set)).toBe(true);
    expect(Object.isFrozen(tokens)).toBe(true);
    expect(tokens.set).toBeUndefined();
    expect(tokens.delete).toBeUndefined();
    expect(tokens.clear).toBeUndefined();
    expect(() => Object.assign(tokens, { source: undefined })).toThrow();
    expect(() => {
      (source.value as any).source = '999';
    }).toThrow();
    expect(() =>
      (mode.sets as TokenThemeSetConfig[]).push({
        setId: 'other',
        status: 'enabled',
      }),
    ).toThrow();
    expect(() => (collection.themeIds as string[]).push('other')).toThrow();
    expect(() =>
      (store.getActiveTokenThemes() as Map<string, string>).clear(),
    ).toThrow();
    expect(() =>
      (store.getFlatContext() as Map<string, unknown>).clear(),
    ).toThrow();
    expect(() =>
      (store.getEnabledPaths() as Set<string>).add('changed'),
    ).toThrow();
    const overrides = {
      collection: 'mode',
    };
    const overrideContext = store.getContextWithOverrides(overrides);
    expect(Object.isFrozen(overrideContext)).toBe(true);
    expect(() =>
      (overrideContext.flatContext as Map<string, unknown>).clear(),
    ).toThrow();
    expect(() =>
      (overrideContext.enabledPaths as Set<string>).clear(),
    ).toThrow();
    expect(Object.isFrozen(overrides)).toBe(false);
    overrides.collection = 'caller-can-still-edit';
    expect(store.getTokenLocation('source' as TokenId)).toMatchObject({
      kind: 'Found',
      location: { setId: 'set', path: 'source' },
    });
  });

  it('freezes duplicate set, collection, and mode name conflicts without freezing inputs', () => {
    const { store } = freshStore();
    store.addSet({ id: 'set-a', name: 'Duplicate set', tokens: {} });
    store.addTokenThemeGroup({
      id: 'collection-a',
      name: 'Duplicate collection',
      themeIds: [],
    });
    store.addTokenTheme({
      id: 'mode-a',
      groupId: 'Duplicate group',
      name: 'Duplicate mode',
      sets: [],
    });

    const setInput = { id: 'set-b', name: 'Duplicate set', tokens: {} };
    const collectionInput = {
      id: 'collection-b',
      name: 'Duplicate collection',
      themeIds: [] as string[],
    };
    const modeInput = {
      id: 'mode-b',
      groupId: 'Duplicate group',
      name: 'Duplicate mode',
      sets: [] as TokenThemeSetConfig[],
    };
    const conflicts = [
      store.addSet(setInput),
      store.addTokenThemeGroup(collectionInput),
      store.addTokenTheme(modeInput),
    ];

    for (const conflict of conflicts) {
      expect(conflict.ok).toBe(false);
      expect(Object.isFrozen(conflict)).toBe(true);
      if (!conflict.ok && 'conflictingIds' in conflict) {
        expect(Object.isFrozen(conflict.conflictingIds)).toBe(true);
        expect(() =>
          (conflict.conflictingIds as string[]).push('changed'),
        ).toThrow();
      }
    }
    expect(Object.isFrozen(setInput)).toBe(false);
    expect(Object.isFrozen(setInput.tokens)).toBe(false);
    expect(Object.isFrozen(collectionInput)).toBe(false);
    expect(Object.isFrozen(collectionInput.themeIds)).toBe(false);
    expect(Object.isFrozen(modeInput)).toBe(false);
    expect(Object.isFrozen(modeInput.sets)).toBe(false);
  });

  it('freezes location, conflict, and duplicate result records recursively', () => {
    const generated = ['copy-id', 'copy-batch'];
    const { store } = freshStore({
      tokenIdGenerator: () => generated.shift() ?? 'unused',
    });
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: { source: numberToken('source', 'set', 'source') },
    });
    const location = store.getTokenLocation('source' as TokenId);
    expect(location.kind).toBe('Found');
    expect(Object.isFrozen(location)).toBe(true);
    if (location.kind === 'Found') {
      expect(Object.isFrozen(location.location)).toBe(true);
      expect(() => {
        (location.location as any).path = 'changed';
      }).toThrow();
    }

    const duplicate = store.duplicateTokenAsNew({
      tokenId: 'source' as TokenId,
      destination: { setId: 'set', path: 'copy' },
    });
    expect(Object.isFrozen(duplicate)).toBe(true);

    const callerOwnedDestination = { setId: 'set', path: 'copy-2' };
    const batch = store.duplicateTokensBatch([
      {
        tokenId: 'source' as TokenId,
        destination: callerOwnedDestination,
      },
    ]);
    expect(batch.ok).toBe(true);
    expect(Object.isFrozen(batch)).toBe(true);
    if (batch.ok) {
      expect(Object.isFrozen(batch.duplicates[0])).toBe(true);
      expect(Object.isFrozen(batch.duplicates[0]!.location)).toBe(true);
    }
    expect(Object.isFrozen(callerOwnedDestination)).toBe(false);
    callerOwnedDestination.path = 'caller-can-still-edit';

    const conflict = store.duplicateTokenAsNew({
      tokenId: 'source' as TokenId,
      destination: { setId: 'set', path: 'source' },
    });
    expect(conflict.ok).toBe(false);
    expect(Object.isFrozen(conflict)).toBe(true);
    if (!conflict.ok && conflict.reason === 'TokenNameConflict') {
      expect(Object.isFrozen(conflict.conflictingIds)).toBe(true);
      expect(() =>
        (conflict.conflictingIds as TokenId[]).push('changed' as TokenId),
      ).toThrow();
    }
    expect(store.getTokenAtPath('set', 'source')).toMatchObject({
      kind: 'Found',
      tokenId: 'source',
    });
  });

  it('returns defensive read-only location and nested path indexes', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      tokens: { source: numberToken('source', 'set', 'source') },
    });

    const locationIndex = (store as any).getTokenLocationIndex?.() as
      | Map<TokenId, unknown>
      | undefined;
    const pathIndex = (store as any).getTokenPathIndex?.() as
      | Map<string, Map<string, unknown>>
      | undefined;
    expect(locationIndex).toBeDefined();
    expect(pathIndex).toBeDefined();
    expect(() => locationIndex!.clear()).toThrow();
    expect(() => pathIndex!.get('set')!.clear()).toThrow();

    store.renameToken('source' as TokenId, 'source', 'renamed');
    const nextLocationIndex = (store as any).getTokenLocationIndex() as Map<
      TokenId,
      readonly { readonly path: string }[]
    >;
    const nextPathIndex = (store as any).getTokenPathIndex() as Map<
      string,
      Map<string, unknown>
    >;
    expect(nextLocationIndex).not.toBe(locationIndex);
    expect(nextPathIndex).not.toBe(pathIndex);
    expect((locationIndex!.get('source' as TokenId) as any)[0].path).toBe(
      'source',
    );
    expect(pathIndex!.get('set')!.has('source')).toBe(true);
    expect(nextLocationIndex.get('source' as TokenId)?.[0]?.path).toBe(
      'renamed',
    );
    expect(nextPathIndex.get('set')!.has('renamed')).toBe(true);
    expect(store.getTokenAtPath('set', 'source')).toMatchObject({
      kind: 'Missing',
    });
  });

  it('rebuilds only the ownership domain changed by each observer tick', () => {
    const rebuild = vi.fn();
    const { store } = freshStore({ onOwnershipIndexRebuild: rebuild });
    rebuild.mockClear();

    store.addTokenTheme({
      id: 'mode',
      name: 'Mode',
      groupId: 'Group',
      sets: [],
    });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual(['themes']);
    rebuild.mockClear();

    store.addTokenThemeGroup({
      id: 'collection',
      name: 'Collection',
      themeIds: ['mode'],
    });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual([
      'themeGroups',
    ]);
    rebuild.mockClear();

    store.addSet({ id: 'set', name: 'Set', tokens: {} });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual(['sets']);
  });

  it('updates a single changed set without rescanning tokens in other sets', () => {
    const rebuild = vi.fn();
    const { store } = freshStore({ onOwnershipIndexRebuild: rebuild });
    for (let index = 0; index < 100; index += 1) {
      const id = `set-${index}`;
      store.addSet({
        id,
        name: id,
        tokens: {
          [`var-${index}`]: numberToken(`var-${index}`, id, `path-${index}`),
        },
      });
    }
    rebuild.mockClear();

    store.setToken(
      'set-50',
      'var-new' as TokenId,
      numberToken('var-new', 'set-50', 'new'),
    );

    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]?.[1]).toEqual({ tokensVisited: 1 });
  });

  it('keeps observer work constant for token-level deltas in a 100k-token set', () => {
    const ydoc = new Y.Doc();
    const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
    const ySet = new Y.Map<unknown>();
    const yTokens = new Y.Map<Y.Map<unknown>>();
    ySet.set(SYS_ID, 'large');
    ySet.set(SYS_NAME, 'Large');
    ySet.set(SYS_INDEX, 'a0');
    ySet.set(SET_TOKENS, yTokens);
    ySets.set('large', ySet);
    ydoc.transact(() => {
      for (let index = 0; index < 100_000; index += 1) {
        const token = new Y.Map<unknown>();
        // Two owners per path creates 50k conflict records; observer work must
        // still stay bounded because conflict sorting/materialization is lazy.
        token.set(TOKEN_PATH, `path-${Math.floor(index / 2)}`);
        token.set(TOKEN_TYPE, 'number');
        token.set(TOKEN_VALUE, { type: 'number', source: String(index) });
        yTokens.set(`token-${index}`, token);
      }
    });

    const work = vi.fn();
    const yTokenThemes = ydoc.getMap<Y.Map<unknown>>('themes');
    const yTokenThemeGroups = ydoc.getMap<Y.Map<unknown>>('themeGroups');
    const store = Reflect.construct(TokenStore, [
      ydoc,
      ySets,
      yTokenThemes,
      yTokenThemeGroups,
      ydoc.getMap<string>('activeThemes'),
      ydoc.getMap<string>('tokenSetStatuses'),
      Symbol('test'),
      { onTokenStoreWork: work },
    ]) as TokenStore;

    const expectWork = (
      expected: Parameters<
        NonNullable<TokenStoreOptions['onTokenStoreWork']>
      >[0],
    ) => {
      expect(work).toHaveBeenCalledTimes(1);
      expect(work).toHaveBeenLastCalledWith(expected);
      work.mockClear();
    };

    expect(store.getEnabledPaths().has('path-25000')).toBe(false);
    work.mockClear();

    yTokens
      .get('token-50000')!
      .set(TOKEN_VALUE, { type: 'number', source: 'changed' });
    expectWork({
      shadowTokensDecoded: 1,
      ownershipTokensChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 0,
      flatTokensVisited: 1,
    });
    work.mockClear();
    const afterValueEdit = store.getSet('large')!;
    expect(afterValueEdit.tokens.get('token-50000' as TokenId)?.value).toEqual({
      type: 'number',
      source: 'changed',
    });
    expect(work).not.toHaveBeenCalled();
    work.mockClear();
    expect(store.getSets().get('large')).toBe(afterValueEdit);
    expect(work).not.toHaveBeenCalled();
    expect(store.getEnabledPaths().has('path-25000')).toBe(false);
    expect(work).not.toHaveBeenCalled();

    const beforePathChange = store.getSet('large')!;
    yTokens.get('token-50000')!.set(TOKEN_PATH, 'renamed');
    expectWork({
      shadowTokensDecoded: 1,
      ownershipTokensChanged: 1,
      pathBucketsVisited: 2,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 2,
      flatTokensVisited: 2,
    });
    const afterPathChange = store.getSet('large')!;
    expect(afterPathChange).not.toBe(beforePathChange);
    expect(beforePathChange.tokens.get('token-50000' as TokenId)?.path).toBe(
      'path-25000',
    );
    expect(afterPathChange.tokens.get('token-50000' as TokenId)?.path).toBe(
      'renamed',
    );
    work.mockClear();

    const added = new Y.Map<unknown>();
    added.set(TOKEN_PATH, 'added');
    added.set(TOKEN_TYPE, 'number');
    added.set(TOKEN_VALUE, { type: 'number', source: '1' });
    yTokens.set('added', added);
    expectWork({
      shadowTokensDecoded: 1,
      ownershipTokensChanged: 1,
      pathBucketsVisited: 1,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 1,
      flatTokensVisited: 1,
    });

    yTokens.delete('added');
    expectWork({
      shadowTokensDecoded: 0,
      ownershipTokensChanged: 1,
      pathBucketsVisited: 1,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 1,
      flatTokensVisited: 1,
    });

    ySet.set(SYS_NAME, 'Renamed');
    expectWork({
      shadowTokensDecoded: 0,
      ownershipTokensChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 2,
      conflictBucketsVisited: 2,
      flatTokensVisited: 0,
    });

    ySet.set(SYS_INDEX, 'b0');
    expectWork({
      shadowTokensDecoded: 0,
      ownershipTokensChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 0,
      flatTokensVisited: 0,
    });

    for (let index = 0; index < 2_000; index += 1) {
      yTokens.get(`token-${index}`)!.set(TOKEN_VALUE, {
        type: 'number',
        source: `edited-${index}`,
      });
    }
    work.mockClear();
    const afterUnrelatedEdits = store.getSet('large')!;
    expect(afterUnrelatedEdits.tokens.get('token-99999' as TokenId)?.path).toBe(
      'path-49999',
    );
    expect(work).not.toHaveBeenCalled();
    store.destroy();
  }, 60_000);
});
