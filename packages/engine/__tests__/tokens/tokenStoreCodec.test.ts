import { describe, expect, it } from 'vitest';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import { TokenThemeStore, applyPreparedTokenStoreImport, CRYSTAL_TOKEN_EXTENSION_KEY, prepareStandardTokenStoreImport, prepareTokenStoreImport, serializeTokenStore, serializeTokenStoreToStandard, type StandardTokenEntry, type StandardTokenTree } from '@repo/engine/tokens';
import type { TokenId } from '../../src/tokens/types';

function isStandardEntry(
  value: StandardTokenTree | StandardTokenEntry,
): value is StandardTokenEntry {
  return '$value' in value && '$type' in value;
}

function standardEntryAt(tree: StandardTokenTree, path: readonly string[]): StandardTokenEntry {
  let current: StandardTokenTree | StandardTokenEntry = tree;
  for (const segment of path) {
    if (isStandardEntry(current)) throw new Error(`Unexpected Token entry before '${segment}'`);
    const next: StandardTokenTree | StandardTokenEntry | undefined = current[segment];
    if (!next) throw new Error(`Missing standard Token path '${path.join('.')}'`);
    current = next;
  }
  if (!isStandardEntry(current)) throw new Error(`Expected Token entry at '${path.join('.')}'`);
  return current;
}

function nativeWithToken(type: string, value: unknown) {
  return {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens: {
      token: {
        id: 'token',
        tokenSetId: 'set',
        path: 'token.value',
        type,
        value,
      },
    },
    tokenSets: { set: { id: 'set', name: 'Set' } },
    themes: {},
    themeGroups: {},
    activeThemes: {},
    tokenSetOrder: ['set'],
    tokenSetStatuses: { set: 'enabled' },
  };
}

describe('canonical TokenStore persistence', () => {
  it('exports only the day-zero Token vocabulary and rejects the legacy Variable schema', () => {
    const store = createStandaloneTokenStore();
    const tokenId = 'token-color' as TokenId;
    store.addSet({
      id: 'brand/dark',
      name: 'Brand/Dark',
      tokens: {
        [tokenId]: {
          id: tokenId,
          setId: 'brand/dark',
          path: 'color.brand.primary',
          name: 'color.brand.primary',
          type: 'color',
          value: { type: 'color', source: '#123456ff' },
        },
      },
    });

    const serialized = serializeTokenStore(store);

    expect(serialized).toMatchObject({
      kind: 'crystal-token-store',
      schemaVersion: 1,
      tokens: {
        [tokenId]: {
          id: tokenId,
          tokenSetId: 'brand/dark',
          path: 'color.brand.primary',
          type: 'color',
          value: { type: 'color', source: '#123456ff' },
        },
      },
      tokenSets: {
        'brand/dark': { id: 'brand/dark', name: 'Brand/Dark' },
      },
      tokenSetOrder: ['brand/dark'],
    });
    expect(JSON.stringify(serialized)).not.toMatch(
      /variables|modes|collections|activeModes|setStatuses|scopes/,
    );

    const before = serializeTokenStore(store);
    const prepared = prepareTokenStoreImport(
      store,
      {
        kind: 'glaze-variable-store',
        schemaVersion: 1,
        sets: {},
        modes: {},
        collections: {},
        activeModes: {},
        setStatuses: {},
      },
      'replace',
    );

    expect(prepared).toEqual({
      ok: false,
      diagnostics: [
        expect.objectContaining({ code: 'unsupported-schema', path: ['kind'] }),
      ],
    });
    expect(serializeTokenStore(store)).toEqual(before);
  });

  it('round-trips canonical ownership, order, statuses, Themes, and authored composite values', () => {
    const source = createStandaloneTokenStore();
    source.addSet({ id: 'foundation', name: 'Foundation/Base', tokens: {} });
    source.addSet({ id: 'brand', name: 'Brand/Dark', tokens: {} });
    source.setTokenSetStatus('foundation', 'reference-only');
    source.setTokenSetStatus('brand', 'enabled');
    source.setToken('brand', 'token-shadow' as TokenId, {
      id: 'token-shadow' as TokenId,
      setId: 'brand',
      path: 'effect.card.shadow',
      name: 'effect.card.shadow',
      type: 'shadow',
      value: {
        type: 'shadow',
        parts: [
          {
            type: 'dropShadow',
            color: '{color.shadow}',
            x: '0px',
            y: '4px',
            blur: '12px',
            spread: '-2px',
            blendMode: 'multiply',
          },
          {
            type: 'innerShadow',
            color: '#ffffff20',
            x: '0px',
            y: '1px',
            blur: '2px',
            spread: '0px',
          },
        ],
      },
    });
    const themes = new TokenThemeStore(source);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [
        { setId: 'foundation', status: 'reference-only' },
        { setId: 'brand', status: 'enabled' },
      ],
    });
    themes.selectTokenTheme('scheme', 'dark');

    const serialized = serializeTokenStore(source);
    const restored = createStandaloneTokenStore();
    const prepared = prepareTokenStoreImport(restored, serialized, 'replace');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;

    applyPreparedTokenStoreImport(restored, prepared.value);

    expect(serializeTokenStore(restored)).toEqual(serialized);
  });

  it('uses registry standard metadata and falls back to the same-named type when exactness metadata is absent', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        number: {
          id: 'number' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });

    const standard = serializeTokenStoreToStandard(source);
    const entry = standardEntryAt(standard.tokenSets.set!.tokens, ['metric', 'value']);
    expect(entry).toMatchObject({
      $type: 'number',
      $extensions: {
        [CRYSTAL_TOKEN_EXTENSION_KEY]: {
          tokenId: 'number',
          type: 'number',
        },
      },
    });
    expect(JSON.stringify(standard)).not.toContain('scopes');

    // Several Crystal types share `$type: 'number'` (Number and Opacity), and
    // our own export pins the exact one in the extension. Stripping that
    // metadata is what a FOREIGN file looks like, and the reading that makes
    // such a file importable is the type the spelling itself names — `number`.
    // Failing here instead would reject every plain DTCG document.
    const withoutExactness = structuredClone(standard);
    const strippedMetadata = standardEntryAt(
      withoutExactness.tokenSets.set!.tokens,
      ['metric', 'value'],
    ).$extensions![CRYSTAL_TOKEN_EXTENSION_KEY]!;
    Reflect.deleteProperty(strippedMetadata as object, 'type');
    const foreign = prepareStandardTokenStoreImport(
      createStandaloneTokenStore(),
      withoutExactness,
      'replace',
    );
    expect(foreign.ok).toBe(true);
    expect(
      foreign.ok
        ? foreign.value.plan.sets[0]?.tokens['number']?.type
        : undefined,
    ).toBe('number');

    const withForeignScopes = structuredClone(standard);
    Object.assign(
      standardEntryAt(withForeignScopes.tokenSets.set!.tokens, ['metric', 'value']).$extensions!,
      { scopes: ['WIDTH_HEIGHT'] },
    );
    const prepared = prepareStandardTokenStoreImport(
      createStandaloneTokenStore(),
      withForeignScopes,
      'replace',
    );
    expect(prepared.ok).toBe(true);
  });

  it('imports the standard $value as source of truth when Crystal exactness metadata is stale', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        number: {
          id: 'number' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });

    const edited = structuredClone(serializeTokenStoreToStandard(source));
    Object.assign(
      standardEntryAt(edited.tokenSets.set!.tokens, ['metric', 'value']),
      { $value: 99 },
    );
    const target = createStandaloneTokenStore();
    const prepared = prepareStandardTokenStoreImport(target, edited, 'replace');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    applyPreparedTokenStoreImport(target, prepared.value);
    expect(serializeTokenStore(target).tokens.number?.value).toEqual({
      type: 'number',
      source: '99',
    });

    const malformed = structuredClone(edited);
    Object.assign(
      standardEntryAt(malformed.tokenSets.set!.tokens, ['metric', 'value']),
      { $value: {} },
    );
    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        malformed,
        'replace',
      ),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'malformed-value',
          path: ['tokenSets', 'set', 'tokens', 'metric', 'value', '$value'],
        }),
      ]),
    });
  });

  it('rejects Crystal color modifier metadata on a non-Color standard Token', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        number: {
          id: 'number' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });
    const standard = structuredClone(serializeTokenStoreToStandard(source));
    const metadata = standardEntryAt(
      standard.tokenSets.set!.tokens,
      ['metric', 'value'],
    ).$extensions![CRYSTAL_TOKEN_EXTENSION_KEY]!;
    Object.assign(metadata, {
      modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
    });

    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        standard,
        'replace',
      ),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'unsupported-value',
          path: [
            'tokenSets',
            'set',
            'tokens',
            'metric',
            'value',
            '$extensions',
            CRYSTAL_TOKEN_EXTENSION_KEY,
            'modifier',
          ],
        }),
      ]),
    });
  });

  it('rejects malformed standard wire types before the forgiving value parser', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        family: {
          id: 'family' as TokenId,
          setId: 'set',
          path: 'font.family',
          name: 'font.family',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'Inter' },
        },
        typography: {
          id: 'typography' as TokenId,
          setId: 'set',
          path: 'font.typography',
          name: 'font.typography',
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '16',
              fontWeight: '400',
              lineHeight: '24',
              letterSpacing: '0',
            },
          },
        },
      },
    });

    const malformedAtomic = structuredClone(
      serializeTokenStoreToStandard(source),
    );
    Object.assign(
      standardEntryAt(malformedAtomic.tokenSets.set!.tokens, ['font', 'family']),
      { $value: null },
    );
    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        malformedAtomic,
        'replace',
      ),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'malformed-value',
          path: ['tokenSets', 'set', 'tokens', 'font', 'family', '$value'],
        }),
      ]),
    });

    const malformedComposite = structuredClone(
      serializeTokenStoreToStandard(source),
    );
    const typographyValue = standardEntryAt(
      malformedComposite.tokenSets.set!.tokens,
      ['font', 'typography'],
    ).$value;
    if (!typographyValue || typeof typographyValue !== 'object') {
      throw new Error('Expected Typography standard object');
    }
    Object.assign(typographyValue, { fontFamily: null });
    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        malformedComposite,
        'replace',
      ),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'malformed-value',
          path: [
            'tokenSets',
            'set',
            'tokens',
            'font',
            'typography',
            '$value',
            'fontFamily',
          ],
        }),
      ]),
    });
  });

  it('fully preflights exact native and Crystal-authored Token values before apply', () => {
    const native = nativeWithToken('number', {
      type: 'number',
      source: '12',
      extra: 'must-not-survive',
    });
    expect(
      prepareTokenStoreImport(createStandaloneTokenStore(), native, 'replace'),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'malformed-value',
          path: ['tokens', 'token', 'value'],
        }),
      ]),
    });

    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        number: {
          id: 'number' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });
    for (const authoredValue of [
      { type: 'number', source: '12', extra: 'must-not-survive' },
      { type: 'bogus', source: '12' },
      null,
    ]) {
      const standard = structuredClone(serializeTokenStoreToStandard(source));
      const metadata = standardEntryAt(
        standard.tokenSets.set!.tokens,
        ['metric', 'value'],
      ).$extensions![CRYSTAL_TOKEN_EXTENSION_KEY]!;
      Object.assign(metadata, { authoredValue });

      expect(
        prepareStandardTokenStoreImport(
          createStandaloneTokenStore(),
          standard,
          'replace',
        ),
      ).toEqual({
        ok: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'malformed-value',
            path: [
              'tokenSets',
              'set',
              'tokens',
              'metric',
              'value',
              '$extensions',
              CRYSTAL_TOKEN_EXTENSION_KEY,
              'authoredValue',
            ],
          }),
        ]),
      });
    }
  });

  it('rejects an explicit non-string Token $type instead of inheriting the group type', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        number: {
          id: 'number' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });
    const standard = structuredClone(serializeTokenStoreToStandard(source));
    const tokens = standard.tokenSets.set!.tokens as Record<string, unknown>;
    tokens.$type = 'number';
    const entry = standardEntryAt(standard.tokenSets.set!.tokens, ['metric', 'value']);
    Object.assign(entry, { $type: 42 });

    expect(
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        standard,
        'replace',
      ),
    ).toEqual({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'malformed-value',
          path: ['tokenSets', 'set', 'tokens', 'metric', 'value', '$type'],
        }),
      ]),
    });
  });

  it('rejects a malformed Crystal tokenId instead of silently generating a new identity', () => {
    const source = createStandaloneTokenStore();
    source.addSet({
      id: 'set',
      name: 'Standard',
      tokens: {
        token: {
          id: 'token' as TokenId,
          setId: 'set',
          path: 'metric.value',
          name: 'metric.value',
          type: 'number',
          value: { type: 'number', source: '12' },
        },
      },
    });
    for (const tokenId of [42, '', '\uD800']) {
      const standard = structuredClone(serializeTokenStoreToStandard(source));
      const metadata = standardEntryAt(
        standard.tokenSets.set!.tokens,
        ['metric', 'value'],
      ).$extensions![CRYSTAL_TOKEN_EXTENSION_KEY]!;
      Object.assign(metadata, { tokenId });

      expect(
        prepareStandardTokenStoreImport(
          createStandaloneTokenStore(),
          standard,
          'replace',
        ),
      ).toEqual({
        ok: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'invalid-id',
            path: [
              'tokenSets',
              'set',
              'tokens',
              'metric',
              'value',
              '$extensions',
              CRYSTAL_TOKEN_EXTENSION_KEY,
              'tokenId',
            ],
          }),
        ]),
      });
    }
  });

  it('returns structured diagnostics for hostile native and standard inputs', () => {
    const hostile = new Proxy(Object.create(null) as Record<string, unknown>, {
      getPrototypeOf: () => {
        throw new Error('hostile prototype');
      },
    });

    for (const result of [
      prepareTokenStoreImport(createStandaloneTokenStore(), hostile, 'replace'),
      prepareStandardTokenStoreImport(
        createStandaloneTokenStore(),
        hostile,
        'replace',
      ),
    ]) {
      expect(result).toEqual({
        ok: false,
        diagnostics: [
          expect.objectContaining({
            code: 'malformed-value',
            path: [],
          }),
        ],
      });
    }
  });

  it.each([
    ['unknown unit', 'dimension', { type: 'dimension', source: '1vh' }],
    ['unknown function', 'number', { type: 'number', source: 'evil(1)' }],
    [
      'incomplete composite',
      'typography',
      { type: 'typography', parts: { fontFamily: 'Inter' } },
    ],
    [
      'invalid modifier',
      'color',
      {
        type: 'color',
        source: '#000000ff',
        modifier: { type: 'rotate', value: '10', space: 'srgb' },
      },
    ],
    ['malformed reference', 'spacing', { type: 'spacing', source: '{missing' }],
  ])('diagnoses a %s before mutation', (_case, type, value) => {
    const store = createStandaloneTokenStore();
    const before = serializeTokenStore(store);
    const result = prepareTokenStoreImport(
      store,
      nativeWithToken(type, value),
      'replace',
    );

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [expect.objectContaining({ code: 'malformed-value' })],
    });
    expect(serializeTokenStore(store)).toEqual(before);
  });
});
