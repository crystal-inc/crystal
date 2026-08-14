import { describe, expect, it, vi } from 'vitest';
import { hashCanonicalJsonValue } from '@repo/shared';
import {
  canonicalizeNativeSceneResourceBundle,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  hashNativeSceneResourceBundle,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneResourceEntryKind,
} from '../../src/serialization';

function bundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 1,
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
    variableSets: [
      {
        id: 'set-a',
        name: 'Theme',
        variables: {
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
    variableModes: [
      {
        id: 'mode-a',
        name: 'Light',
        group: 'Theme',
        selectedSets: [{ setId: 'set-a', status: 'enabled' }],
      },
    ],
    variableCollections: [
      { id: 'collection-a', name: 'Theme', modeIds: ['mode-a'] },
    ],
    activeVariableModes: [{ collectionId: 'collection-a', modeId: 'mode-a' }],
  });
}

describe('NativeSceneResourceBundleV1', () => {
  it('validates and returns one captured view of a shape-shifting bundle', () => {
    const expected = bundle();
    const mutable = JSON.parse(JSON.stringify(expected));
    const shiftedFonts = [{
      ...expected.fonts[0]!,
      contentHash: `sha256:${'0'.repeat(64)}`,
    }];
    let fontReads = 0;
    const shifting = new Proxy(mutable, {
      get: (target, key, receiver) => {
        if (key === 'fonts' && ++fontReads >= 4) return shiftedFonts;
        return Reflect.get(target, key, receiver);
      },
    });

    const decoded = decodeNativeSceneResourceBundle(shifting);

    expect(decoded.fonts[0]?.contentHash).toBe(
      expected.fonts[0]?.contentHash,
    );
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
    ).toThrowError(expect.objectContaining({
      name: 'NativeSceneResourceDecodeLimitError',
      limit: 'binary-resource-count',
      actual: 2,
      maximum: 1,
    }));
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

  it('checks the variable-per-set cap before reading or copying variable descriptors', () => {
    const value = JSON.parse(JSON.stringify(bundle()));
    const keys = Array.from({ length: 10_001 }, (_, index) => `v${index}`);
    const descriptorReads = vi.fn(() => {
      throw new Error('variable descriptor must not be read');
    });
    value.variableSets[0].variables = new Proxy({}, {
      ownKeys: () => keys,
      getOwnPropertyDescriptor: descriptorReads,
    });

    expect(() => decodeNativeSceneResourceBundle(value)).toThrow(
      /variables.*count|too many variables/i,
    );
    expect(descriptorReads).not.toHaveBeenCalled();
  });

  it('uses standard SHA-256 over canonical UTF-8 JSON', () => {
    expect(hashCanonicalJsonValue('abc')).toBe(
      'sha256:6cc43f858fbb763301637b5af970e2a46b46f461f27e5a0f41e009c59b827b25',
    );
  });

  it('owns exact bytes, frozen variable state, hashes every entry, and sorts canonically', () => {
    const value = bundle();

    expect(value.fonts[0]!.bytes).toEqual([0, 1, 255]);
    expect(value.images[0]!.bytes).toEqual([137, 80, 78, 71]);
    expect(value.fonts[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(value.images[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(value.variableSets[0]!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(Object.isFrozen(value.variableSets[0]!.variables)).toBe(true);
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

  it('validates every public resource-entry hash kind and existing hash', () => {
    const value = bundle();
    const entries: Array<
      [NativeSceneResourceEntryKind, { readonly contentHash: string }]
    > = [
      ['font', value.fonts[0]!],
      ['image', value.images[0]!],
      ['variable-set', value.variableSets[0]!],
      ['variable-mode', value.variableModes[0]!],
      ['variable-collection', value.variableCollections[0]!],
      ['active-variable-mode', value.activeVariableModes[0]!],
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
        schemaVersion: 1,
        fonts: [
          { id: 'f', family: 'F', weight: 400, style: 'normal', bytes: [256] },
        ],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/byte/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [
          {
            id: 'mode',
            name: 'Mode',
            group: 'Group',
            selectedSets: [{ setId: 'missing', status: 'enabled' }],
          },
        ],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/missing set/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      } as never),
    ).toThrow(/schemaVersion/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
        unexpected: true,
      } as never),
    ).toThrow(/unknown field/i);

    const sparseBytes = Array(2) as number[];
    sparseBytes[1] = 1;
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/sparse/i);

    expect(NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes).toBeGreaterThan(0);
    expect(NATIVE_SCENE_RESOURCE_LIMITS.maxBundleBytes).toBeGreaterThan(
      NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
    );
  });

  it('preserves JSON-owned __proto__ variable paths and rejects malformed variables', () => {
    const variables = JSON.parse(
      '{"__proto__":{"name":"Safe","type":"string","value":{"type":"string","source":"safe"}}}',
    );
    const value = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [],
      images: [],
      variableSets: [{ id: 'set', name: 'Set', variables }],
      variableModes: [],
      variableCollections: [],
      activeVariableModes: [],
    });
    expect(Object.hasOwn(value.variableSets[0]!.variables, '__proto__')).toBe(
      true,
    );

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [
          { id: 'set', name: 'Set', variables: { broken: {} as never } },
        ],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/required/i);

    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [
          {
            id: 'set',
            name: 'Set',
            variables: {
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
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/only valid for color/i);
  });

  it.each([
    ['selected-set mode', []],
    ['active mode', [{ collectionId: 'collection', modeId: 'mode-cycle' }]],
  ] as const)(
    'validates duplicate variable paths in the effective %s context',
    (_label, activeVariableModes) => {
      expect(() =>
        createNativeSceneResourceBundle({
          schemaVersion: 1,
          fonts: [],
          images: [],
          variableSets: [
            {
              id: 'a-cycle',
              name: 'Cycle',
              variables: {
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
              variables: {
                x: {
                  name: 'Valid',
                  type: 'number',
                  value: { type: 'number', source: '1' },
                },
              },
            },
          ],
          variableModes: [
            {
              id: 'mode-cycle',
              name: 'Cycle',
              group: 'Theme',
              selectedSets: [
                { setId: 'a-cycle', status: 'enabled' },
                { setId: 'z-valid', status: 'disabled' },
              ],
            },
          ],
          variableCollections: [
            {
              id: 'collection',
              name: 'Theme',
              modeIds: ['mode-cycle'],
            },
          ],
          activeVariableModes,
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
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [
          {
            id: 'chain',
            name: 'Chain',
            variables: Object.fromEntries(orderedEntries),
          },
        ],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

    const dependentFirst = createChain(entries);
    const dependencyFirst = createChain([...entries].reverse());

    for (const value of [dependentFirst, dependencyFirst]) {
      expect(Object.keys(value.variableSets[0]!.variables)).toHaveLength(
        10_000,
      );
      expect(value.variableSets[0]!.variables.v0000!.value).toEqual({
        type: 'number',
        source: '{v0001}',
      });
      expect(value.variableSets[0]!.variables.v9999!.value).toEqual({
        type: 'number',
        source: '1',
      });
    }
    expect(canonicalizeNativeSceneResourceBundle(dependentFirst)).toBe(
      canonicalizeNativeSceneResourceBundle(dependencyFirst),
    );
  }, 15_000);

  it('rejects a memoized alias whose referenced variable has an incompatible type', () => {
    expect(() =>
      createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [
          {
            id: 'types',
            name: 'Types',
            variables: {
              text: {
                name: 'Text',
                type: 'string',
                value: { type: 'string', source: 'hello' },
              },
              numberAlias: {
                name: 'Number alias',
                type: 'number',
                value: { type: 'number', source: '{text}' },
              },
            },
          },
        ],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
    ).toThrow(/unresolvable/i);
  });
});
