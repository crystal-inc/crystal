import { describe, expect, it, vi } from 'vitest';
import { createCanonicalByteArray, hashCanonicalJsonValue } from '@repo/shared';
import {
  canonicalizeNativeSceneResourceBundle,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  hashNativeSceneResourceBundle,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneResourceBundleInputV2,
  type NativeSceneResourceEntryKind,
} from '../../src/serialization';

function bundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'font-a',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: [0, 1, 255],
      },
    ],
    images: [
      {
        id: 'image-a',
        mimeType: 'image/png',
        width: 2,
        height: 3,
        bytes: [137, 80, 78, 71],
      },
    ],
    tokenSets: [
      {
        id: 'set-a',
        name: 'Theme',
        tokens: {
          'brand.primary': {
            name: 'Primary',
            type: 'color',
            value: { type: 'color', source: '#ff0000' },
          },
          'brand.alias': {
            name: 'Alias',
            type: 'color',
            value: { type: 'color', source: '{brand.primary}' },
          },
        },
      },
    ],
    themes: [
      {
        id: 'mode-a',
        name: 'Light',
        themeGroupId: 'collection-a',
        tokenSetStatuses: [{ tokenSetId: 'set-a', status: 'enabled' }],
      },
    ],
    themeGroups: [{ id: 'collection-a', name: 'Theme', themeIds: ['mode-a'] }],
    activeThemes: [{ themeGroupId: 'collection-a', themeId: 'mode-a' }],
  });
}

describe('NativeSceneResourceBundleV2', () => {
  it('allows fallback styles/subsets from one logical family and rejects two fallback families', () => {
    const input = {
      schemaVersion: 2 as const,
      fonts: [
        {
          id: 'a-regular-latin',
          family: 'A',
          weight: 400,
          style: 'normal' as const,
          subsetTag: 'latin',
          bytes: [1],
          isFallback: true,
        },
        {
          id: 'a-bold-cyrillic',
          family: 'A',
          weight: 700,
          style: 'normal' as const,
          subsetTag: 'cyrillic',
          bytes: [2],
          isFallback: true,
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    };
    const created = createNativeSceneResourceBundle(input);
    expect(created.fonts.map(({ subsetTag }) => subsetTag)).toEqual([
      'cyrillic',
      'latin',
    ]);
    const latin = created.fonts.find(({ id }) => id === 'a-regular-latin')!;
    expect(latin.contentHash).not.toBe(
      createNativeSceneResourceBundle({
        ...input,
        fonts: [{ ...input.fonts[0]!, subsetTag: 'latin-ext' }],
      }).fonts[0]!.contentHash,
    );
    expect(() =>
      createNativeSceneResourceBundle({
        ...input,
        fonts: [input.fonts[0]!, { ...input.fonts[1]!, family: 'B' }],
      }),
    ).toThrow(/fallback.*logical family/i);
  });

  it('reuses its own deeply immutable validated resource owner across replay', () => {
    const value = bundle();
    expect(decodeNativeSceneResourceBundle(value)).toBe(value);
    expect(Object.isFrozen(value.fonts[0]!.bytes)).toBe(true);
    expect(Object.isFrozen(value.tokenSets[0]!.tokens)).toBe(true);
    expect(hashNativeSceneResourceBundle(value)).toBe(
      hashCanonicalJsonValue(value),
    );
    expect(hashNativeSceneResourceBundle(value)).toBe(
      hashCanonicalJsonValue(value),
    );
  });
  it('reuses a certified immutable owner after enforcing caller limits', () => {
    const value = bundle();
    expect(
      decodeNativeSceneResourceBundle(value, {
        maxBinaryResourceCount: 2,
        maxBinaryResourceBytes: 7,
      }),
    ).toBe(value);
    const sentinel = Object.freeze({});
    const onLimitExceeded = vi.fn(() => {
      throw sentinel;
    });
    let thrown: unknown;
    try {
      decodeNativeSceneResourceBundle(value, {
        maxBinaryResourceCount: 2,
        maxBinaryResourceBytes: 2,
        onLimitExceeded,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(sentinel);
    expect(onLimitExceeded).toHaveBeenCalledWith({
      limit: 'binary-resource-bytes',
      actual: 3,
      maximum: 2,
    });
  });
  it('still enforces stricter resource limits on previously verified owners', () => {
    const value = bundle();
    expect(() =>
      decodeNativeSceneResourceBundle(value, { maxBinaryResourceCount: 0 }),
    ).toThrow();
    expect(() =>
      decodeNativeSceneResourceBundle(value, { maxBinaryResourceBytes: 0 }),
    ).toThrow();
    expect(() =>
      decodeNativeSceneResourceBundle(value, { maxBinaryResourceBytes: NaN }),
    ).toThrow();
    expect(() =>
      decodeNativeSceneResourceBundle(value, { onLimitExceeded: 1 as never }),
    ).toThrow();
  });
  it('does not confer verified ownership on mutable copies or frozen forged bytes', () => {
    const original = structuredClone(bundle());
    const owned = decodeNativeSceneResourceBundle(original);
    Reflect.set(original.fonts[0]!.bytes, 0, 123);
    expect(owned.fonts[0]!.bytes[0]).toBe(0);
    expect(hashNativeSceneResourceBundle(owned)).toBe(
      hashCanonicalJsonValue(owned),
    );
    expect(() =>
      decodeNativeSceneResourceBundle(Object.freeze(original)),
    ).toThrow();
    expect(() => hashNativeSceneResourceBundle(original)).toThrow();
  });

  it('uses only the canonical Token and Theme vocabulary', () => {
    const value = bundle();
    expect(value.schemaVersion).toBe(2);
    expect(value).toMatchObject({
      tokenSetOrder: ['set-a'],
      tokenSetStatuses: { 'set-a': 'enabled' },
    });
    expect(JSON.stringify(value)).not.toMatch(
      /variableSets|variableModes|variableCollections|activeVariableModes|variables|selectedSets|themeGroupName|modeIds|collectionId|modeId|scopes/,
    );

    const incompleteV2 = structuredClone(value);
    Reflect.deleteProperty(incompleteV2, 'tokenSetStatuses');
    expect(() => decodeNativeSceneResourceBundle(incompleteV2)).toThrow(
      /tokenSetStatuses.*required/i,
    );
  });

  it('combines active Theme statuses by priority independent of Theme Group order', () => {
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'alias',
            name: 'Alias',
            tokens: {
              alias: {
                name: 'Alias',
                type: 'number',
                value: { type: 'number', source: '{base}' },
              },
            },
          },
          {
            id: 'base',
            name: 'Base',
            tokens: {
              base: {
                name: 'Base',
                type: 'number',
                value: { type: 'number', source: '1' },
              },
            },
          },
        ],
        themes: [
          {
            id: 'complete',
            name: 'Complete',
            themeGroupId: 'a',
            tokenSetStatuses: [
              { tokenSetId: 'alias', status: 'enabled' },
              { tokenSetId: 'base', status: 'enabled' },
            ],
          },
          {
            id: 'sparse',
            name: 'Sparse',
            themeGroupId: 'z',
            tokenSetStatuses: [{ tokenSetId: 'base', status: 'disabled' }],
          },
        ],
        themeGroups: [
          { id: 'a', name: 'A', themeIds: ['complete'] },
          { id: 'z', name: 'Z', themeIds: ['sparse'] },
        ],
        activeThemes: [
          { themeGroupId: 'a', themeId: 'complete' },
          { themeGroupId: 'z', themeId: 'sparse' },
        ],
      }),
    ).not.toThrow();
  });

  it('validates the manual fallback in canonical Token Set cascade order', () => {
    type TokenSetInput = NativeSceneResourceBundleInputV2['tokenSets'][number];
    const earlySet = {
      id: 'z-early',
      name: 'Early',
      tokens: {
        shared: {
          name: 'Early number',
          type: 'number' as const,
          value: { type: 'number' as const, source: '1' },
        },
      },
    } satisfies TokenSetInput;
    const lateSet = {
      id: 'a-late',
      name: 'Late',
      tokens: {
        shared: {
          name: 'Late text',
          type: 'fontFamily' as const,
          value: { type: 'fontFamily' as const, source: 'text' },
        },
      },
    } satisfies TokenSetInput;
    const aliasSet = {
      id: 'alias',
      name: 'Alias',
      tokens: {
        alias: {
          name: 'Alias',
          type: 'number' as const,
          value: { type: 'number' as const, source: '{shared}' },
        },
      },
    } satisfies TokenSetInput;
    const tokenSets = [earlySet, lateSet, aliasSet];
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets,
        tokenSetOrder: ['z-early', 'a-late', 'alias'],
        tokenSetStatuses: {
          'z-early': 'enabled',
          'a-late': 'enabled',
          alias: 'enabled',
        },
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/incompatible|unresolvable/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [earlySet, aliasSet],
        tokenSetOrder: ['z-early', 'alias'],
        tokenSetStatuses: {
          'z-early': 'disabled',
          alias: 'enabled',
        },
        themes: [
          {
            id: 'inactive',
            name: 'Inactive',
            themeGroupId: 'group',
            tokenSetStatuses: [
              { tokenSetId: 'z-early', status: 'disabled' },
              { tokenSetId: 'alias', status: 'disabled' },
            ],
          },
        ],
        themeGroups: [{ id: 'group', name: 'Group', themeIds: ['inactive'] }],
        activeThemes: [],
      }),
    ).toThrow(/missing|unresolvable/i);
  });

  it.each([
    [
      'textCase option',
      {
        name: 'Case',
        type: 'textCase',
        value: { type: 'textCase', source: 'sideways' },
      },
    ],
    [
      'Border style option',
      {
        name: 'Border',
        type: 'stroke',
        value: {
          type: 'stroke',
          parts: { color: '#000000', width: '1px', style: 'double' },
        },
      },
    ],
    [
      'Shadow blend mode option',
      {
        name: 'Shadow',
        type: 'effect',
        value: {
          type: 'effect',
          parts: {
            type: 'dropShadow',
            color: '#000000',
            x: '0px',
            y: '0px',
            radius: '1px',
            spread: '0px',
            blendMode: 'made-up',
          },
        },
      },
    ],
  ] as const)('uses the registry to reject an invalid %s', (_label, token) => {
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [{ id: 'set', name: 'Set', tokens: { token } }],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/registry schema/i);
  });

  it('requires every Theme to have exactly one matching Theme Group owner', () => {
    const input = {
      schemaVersion: 2 as const,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [
        {
          id: 'theme',
          name: 'Theme',
          themeGroupId: 'group',
          tokenSetStatuses: [],
        },
      ],
      themeGroups: [] as { id: string; name: string; themeIds: string[] }[],
      activeThemes: [],
    };
    expect(() => createNativeSceneResourceBundle(input)).toThrow(
      /owner|orphan/i,
    );

    input.themeGroups = [
      { id: 'first', name: 'Group', themeIds: ['theme'] },
      { id: 'second', name: 'Group', themeIds: ['theme'] },
    ];
    expect(() => createNativeSceneResourceBundle(input)).toThrow(
      /multiple|owner/i,
    );
  });
  it('validates and returns one captured view of a shape-shifting bundle', () => {
    const expected = bundle();
    const mutable = JSON.parse(JSON.stringify(expected));
    const shiftedFonts = [
      {
        ...expected.fonts[0]!,
        contentHash: `sha256:${'0'.repeat(64)}`,
      },
    ];
    let fontReads = 0;
    const shifting = new Proxy(mutable, {
      get: (target, key, receiver) => {
        if (key === 'fonts' && ++fontReads >= 4) return shiftedFonts;
        return Reflect.get(target, key, receiver);
      },
    });

    const decoded = decodeNativeSceneResourceBundle(shifting);

    expect(decoded.fonts[0]?.contentHash).toBe(expected.fonts[0]?.contentHash);
  });

  it('throws a structured candidate byte limit before allocating that byte array', () => {
    const value = JSON.parse(JSON.stringify(bundle()));
    const byteOwnKeys = vi.fn(() => {
      throw new Error('byte entries must not be inspected');
    });
    value.fonts[0].bytes = new Proxy(value.fonts[0].bytes, {
      ownKeys: byteOwnKeys,
    });
    const NativeArray = globalThis.Array;
    const matchingAllocations = vi.fn();
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (argumentsList.length === 1 && argumentsList[0] === 3) {
          matchingAllocations();
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    vi.stubGlobal('Array', InstrumentedArray);
    try {
      let error: unknown;
      try {
        decodeNativeSceneResourceBundle(value, {
          maxBinaryResourceBytes: 2,
          maxBinaryResourceCount: 2,
        });
      } catch (caught) {
        error = caught;
      }
      expect(error).toMatchObject({
        name: 'NativeSceneResourceDecodeLimitError',
        limit: 'binary-resource-bytes',
        actual: 3,
        maximum: 2,
      });
      expect(byteOwnKeys).not.toHaveBeenCalled();
      expect(matchingAllocations).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Array', NativeArray);
    }
  });

  it('throws a structured candidate resource-count limit', () => {
    expect(() =>
      decodeNativeSceneResourceBundle(bundle(), {
        maxBinaryResourceBytes: 16,
        maxBinaryResourceCount: 1,
      }),
    ).toThrowError(
      expect.objectContaining({
        name: 'NativeSceneResourceDecodeLimitError',
        limit: 'binary-resource-count',
        actual: 2,
        maximum: 1,
      }),
    );
  });

  it('lets a trusted caller translate a decoder-owned limit with a private sentinel', () => {
    const sentinel = Object.freeze({});
    let captured: unknown;
    let thrown: unknown;

    try {
      decodeNativeSceneResourceBundle(bundle(), {
        maxBinaryResourceBytes: 16,
        maxBinaryResourceCount: 1,
        onLimitExceeded: (details) => {
          captured = details;
          throw sentinel;
        },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(sentinel);
    expect(captured).toEqual({
      limit: 'binary-resource-count',
      actual: 2,
      maximum: 1,
    });
    expect(Object.isFrozen(captured)).toBe(true);
  });

  it('checks the token-per-set cap before reading or copying token descriptors', () => {
    const value = JSON.parse(JSON.stringify(bundle()));
    const keys = Array.from({ length: 10_001 }, (_, index) => `v${index}`);
    const descriptorReads = vi.fn(() => {
      throw new Error('token descriptor must not be read');
    });
    value.tokenSets[0].tokens = new Proxy(
      {},
      {
        ownKeys: () => keys,
        getOwnPropertyDescriptor: descriptorReads,
      },
    );

    expect(() => decodeNativeSceneResourceBundle(value)).toThrow(
      /tokens.*count|too many tokens/i,
    );
    expect(descriptorReads).not.toHaveBeenCalled();
  });

  it('bounds Token Set order and statuses before reading or copying their entries', () => {
    const value = JSON.parse(JSON.stringify(bundle()));
    const order = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets + 1 },
      (_unused, index) => `set-${index}`,
    );
    const orderDescriptorReads = vi.fn(() => {
      throw new Error('Token Set order entry must not be read');
    });
    value.tokenSetOrder = new Proxy(order, {
      getOwnPropertyDescriptor: (target, key) =>
        key === 'length'
          ? Reflect.getOwnPropertyDescriptor(target, key)
          : orderDescriptorReads(),
    });
    expect(() => decodeNativeSceneResourceBundle(value)).toThrow(
      /tokenSetOrder.*count|Token Set order.*limit/i,
    );
    expect(orderDescriptorReads).not.toHaveBeenCalled();

    const statuses = Object.fromEntries(order.map((id) => [id, 'enabled']));
    const statusDescriptorReads = vi.fn(() => {
      throw new Error('Token Set status entry must not be read');
    });
    value.tokenSetOrder = ['set-a'];
    value.tokenSetStatuses = new Proxy(statuses, {
      getOwnPropertyDescriptor: statusDescriptorReads,
    });
    expect(() => decodeNativeSceneResourceBundle(value)).toThrow(
      /tokenSetStatuses.*count|Token Set statuses.*limit/i,
    );
    expect(statusDescriptorReads).not.toHaveBeenCalled();
  });

  it('uses standard SHA-256 over canonical UTF-8 JSON', () => {
    expect(hashCanonicalJsonValue('abc')).toBe(
      'sha256:6cc43f858fbb763301637b5af970e2a46b46f461f27e5a0f41e009c59b827b25',
    );
  });

  it('owns exact bytes, frozen token state, hashes every entry, and sorts canonically', () => {
    const value = bundle();

    expect(value.fonts[0]!.bytes).toEqual([0, 1, 255]);
    expect(value.images[0]!.bytes).toEqual([137, 80, 78, 71]);
    expect(value.fonts[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(value.images[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(value.tokenSets[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(Object.isFrozen(value.tokenSets[0]!.tokens)).toBe(true);
    expect(hashNativeSceneResourceBundle(value)).toMatch(
      /^sha256:[a-f0-9]{64}$/,
    );
  });

  it('canonical hashes cover exact bytes and metadata', () => {
    const original = bundle();
    const changedBytes = createNativeSceneResourceBundle({
      ...original,
      fonts: [{ ...original.fonts[0]!, bytes: [0, 1, 254] }],
    });
    const changedMetadata = createNativeSceneResourceBundle({
      ...original,
      fonts: [{ ...original.fonts[0]!, family: 'Inter Display' }],
    });

    expect(hashNativeSceneResourceBundle(changedBytes)).not.toBe(
      hashNativeSceneResourceBundle(original),
    );
    expect(hashNativeSceneResourceBundle(changedMetadata)).not.toBe(
      hashNativeSceneResourceBundle(original),
    );
  });

  it('normalizes an explicit false fallback marker like an omitted marker', () => {
    const font = {
      id: 'font',
      family: 'Inter',
      weight: 400,
      style: 'normal' as const,
      bytes: [1, 2, 3],
    };

    expect(
      hashNativeSceneResourceEntry('font', { ...font, isFallback: false }),
    ).toBe(hashNativeSceneResourceEntry('font', font));
  });

  it('validates every public resource-entry hash kind and existing hash', () => {
    const value = bundle();
    const entries: Array<
      [NativeSceneResourceEntryKind, { readonly contentHash: string }]
    > = [
      ['font', value.fonts[0]!],
      ['image', value.images[0]!],
      ['token-set', value.tokenSets[0]!],
      ['theme', value.themes[0]!],
      ['theme-group', value.themeGroups[0]!],
      ['active-theme', value.activeThemes[0]!],
    ];

    for (const [kind, entry] of entries)
      expect(hashNativeSceneResourceEntry(kind, entry)).toBe(entry.contentHash);

    expect(() =>
      hashNativeSceneResourceEntry('font', {
        ...value.fonts[0],
        contentHash: `sha256:${'0'.repeat(64)}`,
      }),
    ).toThrow(/hash mismatch/i);
  });

  it('rejects hostile public resource-entry hash inputs without invoking accessors', () => {
    const font = {
      id: 'font',
      family: 'Inter',
      weight: 400,
      style: 'normal',
      bytes: [0, 1, 255],
    };
    let getterInvoked = false;
    const accessor = { ...font };
    Object.defineProperty(accessor, 'family', {
      enumerable: true,
      configurable: true,
      get() {
        getterInvoked = true;
        return 'Inter';
      },
    });
    expect(() => hashNativeSceneResourceEntry('font', accessor)).toThrow(
      /data property/i,
    );
    expect(getterInvoked).toBe(false);

    const symbol = { ...font, [Symbol('hostile')]: true };
    expect(() => hashNativeSceneResourceEntry('font', symbol)).toThrow(
      /symbol/i,
    );

    const inherited = Object.assign(Object.create({ hostile: true }), font);
    expect(() => hashNativeSceneResourceEntry('font', inherited)).toThrow(
      /prototype/i,
    );

    const sparseBytes = Array(2) as number[];
    sparseBytes[1] = 1;
    expect(() =>
      hashNativeSceneResourceEntry('font', { ...font, bytes: sparseBytes }),
    ).toThrow(/sparse/i);

    expect(() =>
      hashNativeSceneResourceEntry('font', { ...font, unexpected: true }),
    ).toThrow(/unknown field/i);
    expect(() => hashNativeSceneResourceEntry('image', font)).toThrow();
    expect(() =>
      hashNativeSceneResourceEntry('unknown' as never, font),
    ).toThrow(/kind/i);
  });

  it('decodes without aliasing input records or byte arrays', () => {
    const input = JSON.parse(JSON.stringify(bundle()));
    const decoded = decodeNativeSceneResourceBundle(input);

    expect(decoded).not.toBe(input);
    expect(decoded.fonts[0]!.bytes).not.toBe(input.fonts[0].bytes);
    const canonicalBeforeMutation =
      canonicalizeNativeSceneResourceBundle(decoded);
    input.fonts[0].bytes[0] = 99;
    expect(decoded.fonts[0]!.bytes[0]).toBe(0);
    expect(() => {
      (decoded.fonts[0]!.bytes as number[])[0] = 77;
    }).toThrow();
    expect(canonicalizeNativeSceneResourceBundle(decoded)).toBe(
      canonicalBeforeMutation,
    );
  });

  it('rejects hash mismatches, duplicate ids, non-byte values, and explicit bound violations', () => {
    const hashMismatch = JSON.parse(JSON.stringify(bundle()));
    hashMismatch.images[0].bytes[0] = 0;
    expect(() => decodeNativeSceneResourceBundle(hashMismatch)).toThrow(
      /hash/i,
    );

    const duplicate = JSON.parse(JSON.stringify(bundle()));
    duplicate.fonts.push({ ...duplicate.fonts[0] });
    expect(() => decodeNativeSceneResourceBundle(duplicate)).toThrow(
      /duplicate/i,
    );

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          { id: 'f', family: 'F', weight: 400, style: 'normal', bytes: [256] },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/byte/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [
          {
            id: 'mode',
            name: 'Mode',
            themeGroupId: 'group',
            tokenSetStatuses: [{ tokenSetId: 'missing', status: 'enabled' }],
          },
        ],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/missing set/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      } as never),
    ).toThrow(/schemaVersion/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
        unexpected: true,
      } as never),
    ).toThrow(/unknown field/i);

    const sparseBytes = Array(2) as number[];
    sparseBytes[1] = 1;
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'sparse',
            family: 'Sparse',
            weight: 400,
            style: 'normal',
            bytes: sparseBytes,
          },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/sparse/i);

    expect(NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes).toBeGreaterThan(0);
    expect(NATIVE_SCENE_RESOURCE_LIMITS.maxBundleBytes).toBeGreaterThan(
      NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
    );
  });

  it('preserves JSON-owned __proto__ token paths and rejects malformed tokens', () => {
    const tokens = JSON.parse(
      '{"__proto__":{"name":"Safe","type":"fontFamily","value":{"type":"fontFamily","source":"safe"}}}',
    );
    const value = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [{ id: 'set', name: 'Set', tokens }],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    expect(Object.hasOwn(value.tokenSets[0]!.tokens, '__proto__')).toBe(true);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          { id: 'set', name: 'Set', tokens: { broken: {} as never } },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/required/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'set',
            name: 'Set',
            tokens: {
              broken: {
                name: 'Broken',
                type: 'number',
                value: {
                  type: 'number',
                  source: '1',
                  modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
                } as never,
              },
            },
          },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/only valid for color/i);
  });

  it.each([
    ['selected-set mode', []],
    ['active mode', [{ themeGroupId: 'collection', themeId: 'mode-cycle' }]],
  ] as const)(
    'validates duplicate token paths in the effective %s context',
    (_label, activeThemes) => {
      expect(() =>
        createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [],
          images: [],
          tokenSets: [
            {
              id: 'a-cycle',
              name: 'Cycle',
              tokens: {
                x: {
                  name: 'Cycle',
                  type: 'number',
                  value: { type: 'number', source: '{x}' },
                },
              },
            },
            {
              id: 'z-valid',
              name: 'Valid',
              tokens: {
                x: {
                  name: 'Valid',
                  type: 'number',
                  value: { type: 'number', source: '1' },
                },
              },
            },
          ],
          themes: [
            {
              id: 'mode-cycle',
              name: 'Cycle',
              themeGroupId: 'collection-a',
              tokenSetStatuses: [
                { tokenSetId: 'a-cycle', status: 'enabled' },
                { tokenSetId: 'z-valid', status: 'disabled' },
              ],
            },
          ],
          themeGroups: [
            {
              id: 'collection',
              name: 'Theme',
              themeIds: ['mode-cycle'],
            },
          ],
          activeThemes,
        }),
      ).toThrow(/cycle|unresolvable/i);
    },
  );

  it('validates equivalent near-limit 10k chains in both insertion directions', () => {
    const entries = Array.from({ length: 10_000 }, (_unused, index) => {
      const path = `v${String(index).padStart(4, '0')}`;
      return [
        path,
        {
          name: path,
          type: 'number' as const,
          value: {
            type: 'number' as const,
            source:
              index === 9_999
                ? '1'
                : `{v${String(index + 1).padStart(4, '0')}}`,
          },
        },
      ] as const;
    });
    const createChain = (orderedEntries: typeof entries) =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'chain',
            name: 'Chain',
            tokens: Object.fromEntries(orderedEntries),
          },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

    const dependentFirst = createChain(entries);
    const dependencyFirst = createChain([...entries].reverse());

    for (const value of [dependentFirst, dependencyFirst]) {
      expect(Object.keys(value.tokenSets[0]!.tokens)).toHaveLength(10_000);
      expect(value.tokenSets[0]!.tokens.v0000!.value).toEqual({
        type: 'number',
        source: '{v0001}',
      });
      expect(value.tokenSets[0]!.tokens.v9999!.value).toEqual({
        type: 'number',
        source: '1',
      });
    }
    expect(canonicalizeNativeSceneResourceBundle(dependentFirst)).toBe(
      canonicalizeNativeSceneResourceBundle(dependencyFirst),
    );
  }, 15_000);

  it('rejects a memoized alias whose referenced token has an incompatible type', () => {
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'types',
            name: 'Types',
            tokens: {
              text: {
                name: 'Text',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: 'hello' },
              },
              numberAlias: {
                name: 'Number alias',
                type: 'number',
                value: { type: 'number', source: '{text}' },
              },
            },
          },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    ).toThrow(/unresolvable/i);
  });
});


it('retains exact canonical resource hashes with codec-owned binary leaves', () => {
  const raw = bundle();
  const typed = new Uint8Array(raw.fonts[0]!.bytes);
  const bytes = createCanonicalByteArray(typed, NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes);
  const resources = createNativeSceneResourceBundle({ ...raw, fonts: [{ ...raw.fonts[0]!, bytes }] });
  typed.fill(17);
  expect(resources.fonts[0]!.bytes).toBe(bytes);
  expect(resources.fonts[0]!.contentHash).toBe(raw.fonts[0]!.contentHash);
  expect(canonicalizeNativeSceneResourceBundle(resources)).toBe(canonicalizeNativeSceneResourceBundle(raw));
  expect(hashNativeSceneResourceBundle(resources)).toBe(hashNativeSceneResourceBundle(raw));
});

describe('program resources', () => {
  const definition = {
    id: 'prog-1',
    name: 'Noise',
    role: 'fill' as const,
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [
      { name: 'speed', label: 'Speed', type: 'number' as const, min: 0, max: 4, default: 1 },
    ],
  };
  const base = {
    schemaVersion: 2 as const,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  };

  it('program resource round-trips', () => {
    const made = createNativeSceneResourceBundle({ ...base, programs: [definition] });
    expect(made.programs).toHaveLength(1);
    expect(made.programs![0]).toMatchObject(definition);
    const again = decodeNativeSceneResourceBundle(JSON.parse(JSON.stringify(made)));
    expect(again).toEqual(made);
    expect(hashNativeSceneResourceBundle(again)).toBe(hashNativeSceneResourceBundle(made));
  });

  it('keeps bundles without programs byte-identical to before', () => {
    const made = createNativeSceneResourceBundle(base);
    expect('programs' in made).toBe(false);
    const withEmpty = createNativeSceneResourceBundle({ ...base, programs: [] });
    expect(canonicalizeNativeSceneResourceBundle(withEmpty)).toBe(
      canonicalizeNativeSceneResourceBundle(made),
    );
  });

  it('refuses an invalid program definition', () => {
    expect(() =>
      createNativeSceneResourceBundle({ ...base, programs: [{ ...definition, source: '' }] }),
    ).toThrow(/not a valid program/);
  });

  it('refuses a tampered program hash and duplicate ids', () => {
    const made = createNativeSceneResourceBundle({ ...base, programs: [definition] });
    const tampered = JSON.parse(JSON.stringify(made));
    tampered.programs[0].name = 'Other';
    expect(() => decodeNativeSceneResourceBundle(tampered)).toThrow(/hash/i);
    expect(() =>
      createNativeSceneResourceBundle({ ...base, programs: [definition, definition] }),
    ).toThrow(/Duplicate/);
  });

  it('hashes a program entry through the public entry hash', () => {
    expect(hashNativeSceneResourceEntry('program', definition)).toMatch(/^sha256:/);
  });
});
