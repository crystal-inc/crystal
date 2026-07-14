import fc from 'fast-check';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  createVariableId,
  deriveLegacyVariableId,
  encodeLegacyVariableIdentityInput,
  type VariableId,
} from '../../src/variables';
import {
  createVariableIdFrom,
  encodeLegacyVariableIdentityInputFromBytes,
} from '../../src/variables/identity';

const unicodeFieldArbitrary = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 32 }),
  fc.string({ unit: 'grapheme', maxLength: 24 }),
  fc.array(
    fc.constantFrom('\0', '\u0001', 'e\u0301', '😀', '𝄞', '👩‍💻'),
    { maxLength: 24 },
  ).map((units) => units.join('')),
);

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('variable identity', () => {
  describe('createVariableId', () => {
    it('delegates its zero-argument production path to the shared generator', async () => {
      const sharedGenerateId = vi.fn(() => 'shared-generator:sentinel');
      vi.resetModules();
      vi.doMock('@repo/shared', () => ({ generateId: sharedGenerateId }));

      try {
        const identity = await import('../../src/variables/identity');

        expect(identity.createVariableId()).toBe('shared-generator:sentinel');
        expect(sharedGenerateId).toHaveBeenCalledTimes(1);
      } finally {
        vi.doUnmock('@repo/shared');
        vi.resetModules();
      }
    });

    it('replays identical injected sequences deterministically and exactly once per ID', () => {
      const sequence = ['opaque:first', 'opaque:test/value', 'opaque:😀'];
      const makeGenerator = () => {
        let calls = 0;
        return {
          generate: () => {
            const value = sequence[calls];
            calls += 1;
            if (value === undefined) throw new Error('Generator called past deterministic sequence');
            return value;
          },
          calls: () => calls,
        };
      };
      const first = makeGenerator();
      const second = makeGenerator();

      const firstIds = sequence.map(() => createVariableIdFrom(first.generate));
      const secondIds = sequence.map(() => createVariableIdFrom(second.generate));

      expect(firstIds).toEqual(sequence);
      expect(secondIds).toEqual(firstIds);
      expect(first.calls()).toBe(sequence.length);
      expect(second.calls()).toBe(sequence.length);
    });

    it('creates unique opaque identities across a batch from the untouched shared default', () => {
      const ids = Array.from({ length: 256 }, () => createVariableId());

      expect(new Set(ids).size).toBe(ids.length);
    });

    it('supports consumers that treat identity as an opaque map key', () => {
      const id = createVariableId();
      const labelsById = new Map<VariableId, string>();

      labelsById.set(id, 'Primary color');

      expect(labelsById.get(id)).toBe('Primary color');
      expectTypeOf(id).toEqualTypeOf<VariableId>();
      expectTypeOf<VariableId>().toMatchTypeOf<string>();
      expectTypeOf<string>().not.toMatchTypeOf<VariableId>();

      const acceptsVariableId = (_variableId: VariableId): void => {};
      // @ts-expect-error A plain string must not be accepted as an opaque VariableId.
      acceptsVariableId('raw-variable-id');
    });
  });

  describe('deriveLegacyVariableId', () => {
    /**
     * Golden values were generated independently with Node.js node:crypto:
     * Buffer.from() encoded the domain/set/path as UTF-8, Buffer.writeUInt32BE()
     * encoded each byte length, Buffer.concat() framed the exact input, and
     * createHash('sha256').update(input).digest('base64url') produced the digest.
     * Production uses TextEncoder, DataView, and Web Crypto instead. inputHex
     * records every exact framed byte independently from the production encoder.
     */
    const goldenVectors = [
      {
        name: 'empty fields',
        setId: '',
        originalPath: '',
        inputHex: '676c617a652d7661726961626c652d7632000000000000000000',
        expected: 'var_NIp7vH0UBvykFIIBNfhHlnvo0iaSweasmHxDqluJor4',
      },
      {
        name: 'ASCII delimiter order',
        setId: 'set-a',
        originalPath: 'path.to.variable',
        inputHex: '676c617a652d7661726961626c652d763200000000057365742d6100000010706174682e746f2e7661726961626c65',
        expected: 'var_R0EUwvlrI6pa-5zgnBSBWIw9c0vmBmsE2NdKRO2xgTw',
      },
      {
        name: 'composed, decomposed, emoji, and non-BMP Unicode',
        setId: 'thème-😀',
        originalPath: 'café/e\u0301/𝄞',
        inputHex: '676c617a652d7661726961626c652d7632000000000b7468c3a86d652df09f98800000000e636166c3a92f65cc812ff09d849e',
        expected: 'var_d0ObgYLTbO7bDt6yUe1E5UsR7Lchny0vED0AsCMpj1E',
      },
      {
        name: 'NUL bytes inside both fields',
        setId: 'set\0part',
        originalPath: 'path\0part',
        inputHex: '676c617a652d7661726961626c652d76320000000008736574007061727400000009706174680070617274',
        expected: 'var_3Rf8cisMR4rXSfNy9rnByQpXOo9MzEKMPYzgZrQaIZ0',
      },
      {
        name: 'genuine replacement character',
        setId: 'replacement-\uFFFD',
        originalPath: 'valid/😀',
        inputHex: '676c617a652d7661726961626c652d7632000000000f7265706c6163656d656e742defbfbd0000000a76616c69642ff09f9880',
        expected: 'var_fnaS7gRUn_zIaWW87m9gDOgJwb-jge0EyTYz0yStlSk',
      },
    ] as const;

    const malformedUtf16Cases = [
      { caseName: 'lone high surrogate', value: '\uD800' },
      { caseName: 'different lone high surrogate', value: '\uD801' },
      { caseName: 'lone low surrogate', value: '\uDC00' },
      { caseName: 'high surrogate not followed by low', value: 'prefix\uD800x' },
      { caseName: 'stray low surrogate after valid text', value: 'valid\uDC00' },
    ] as const;

    const oversizedBytes = {
      byteLength: 0x1_0000_0000,
    } as Uint8Array;

    it.each([
      {
        fieldName: 'setId',
        setIdBytes: oversizedBytes,
        originalPathBytes: new Uint8Array(),
      },
      {
        fieldName: 'originalPath',
        setIdBytes: new Uint8Array(),
        originalPathBytes: oversizedBytes,
      },
    ])('rejects $fieldName when its UTF-8 byte length cannot fit uint32 framing', ({
      fieldName,
      setIdBytes,
      originalPathBytes,
    }) => {
      expect(() => encodeLegacyVariableIdentityInputFromBytes(
        setIdBytes,
        originalPathBytes,
      )).toThrowError(new RangeError(`${fieldName} UTF-8 byte length exceeds uint32 framing`));
    });

    it.each(
      (['setId', 'originalPath'] as const).flatMap((fieldName) => (
        malformedUtf16Cases.map((testCase) => ({ fieldName, ...testCase }))
      )),
    )('rejects $caseName in $fieldName before encoding or digest', async ({ fieldName, value }) => {
      const setId = fieldName === 'setId' ? value : 'valid-set';
      const originalPath = fieldName === 'originalPath' ? value : 'valid.path';
      const expectedError = new RangeError(`${fieldName} must be well-formed UTF-16`);

      expect(() => encodeLegacyVariableIdentityInput(setId, originalPath)).toThrowError(expectedError);
      await expect(deriveLegacyVariableId(setId, originalPath)).rejects.toThrowError(expectedError);
    });

    it.each(goldenVectors)('matches the independent $name golden vector', async ({
      setId,
      originalPath,
      inputHex,
      expected,
    }) => {
      expect(bytesToHex(encodeLegacyVariableIdentityInput(setId, originalPath))).toBe(inputHex);
      await expect(deriveLegacyVariableId(setId, originalPath)).resolves.toBe(expected);
    });

    it('preserves the full SHA-256 digest as unpadded base64url', async () => {
      const id = await deriveLegacyVariableId('set', 'path');

      expect(id).toMatch(/^var_[A-Za-z0-9_-]{43}$/);
      expect(id).not.toContain('=');
    });

    it('separates set and path fields for empty and delimiter-like content', async () => {
      const [empty, setChanged, pathChanged, ordered, reversed] = await Promise.all([
        deriveLegacyVariableId('', ''),
        deriveLegacyVariableId('\0set', ''),
        deriveLegacyVariableId('', '\0path'),
        deriveLegacyVariableId('set\0part', 'path\0part'),
        deriveLegacyVariableId('path\0part', 'set\0part'),
      ]);

      expect(setChanged).not.toBe(empty);
      expect(pathChanged).not.toBe(empty);
      expect(setChanged).not.toBe(pathChanged);
      expect(ordered).not.toBe(reversed);
    });

    it('does not normalize composed and decomposed Unicode', async () => {
      const [composed, decomposed] = await Promise.all([
        deriveLegacyVariableId('set', 'é-😀-𝄞'),
        deriveLegacyVariableId('set', 'e\u0301-😀-𝄞'),
      ]);

      expect(composed).not.toBe(decomposed);
    });

    it('accepts valid surrogate pairs and non-BMP characters', async () => {
      const input = encodeLegacyVariableIdentityInput('\uD83D\uDE00', '\uD834\uDD1E');

      expect(bytesToHex(input)).toContain('f09f9880');
      expect(bytesToHex(input)).toContain('f09d849e');
      await expect(deriveLegacyVariableId('\uD83D\uDE00', '\uD834\uDD1E')).resolves.toMatch(
        /^var_[A-Za-z0-9_-]{43}$/,
      );
    });

    it('accepts genuine U+FFFD without aliasing malformed UTF-16', async () => {
      await expect(deriveLegacyVariableId('\uFFFD', '')).resolves.toMatch(/^var_[A-Za-z0-9_-]{43}$/);
      expect(() => encodeLegacyVariableIdentityInput('\uD800', '')).toThrowError(
        new RangeError('setId must be well-formed UTF-16'),
      );
      expect(() => encodeLegacyVariableIdentityInput('\uD801', '')).toThrowError(
        new RangeError('setId must be well-formed UTF-16'),
      );
    });

    it('separates the NUL cross-tuple alias exposed by delimiter framing', async () => {
      const nulInSetInput = encodeLegacyVariableIdentityInput('\0', '');
      const nulInPathInput = encodeLegacyVariableIdentityInput('', '\0');
      const [nulInSet, nulInPath] = await Promise.all([
        deriveLegacyVariableId('\0', ''),
        deriveLegacyVariableId('', '\0'),
      ]);

      expect(bytesToHex(nulInSetInput)).toBe(
        '676c617a652d7661726961626c652d763200000000010000000000',
      );
      expect(bytesToHex(nulInPathInput)).toBe(
        '676c617a652d7661726961626c652d763200000000000000000100',
      );
      expect(nulInSet).not.toBe(nulInPath);
    });

    it('property: repeated derivation has deterministic oracle equality', async () => {
      await fc.assert(
        fc.asyncProperty(unicodeFieldArbitrary, unicodeFieldArbitrary, async (setId, originalPath) => {
          const [first, second] = await Promise.all([
            deriveLegacyVariableId(setId, originalPath),
            deriveLegacyVariableId(setId, originalPath),
          ]);

          expect(second).toBe(first);
        }),
        { numRuns: 250 },
      );
    });

    it('property: canonical framing separates accepted set and path mutations', () => {
      fc.assert(
        fc.property(unicodeFieldArbitrary, unicodeFieldArbitrary, (setId, originalPath) => {
          const original = bytesToHex(encodeLegacyVariableIdentityInput(setId, originalPath));
          const differentSet = bytesToHex(
            encodeLegacyVariableIdentityInput(`${setId}\0`, originalPath),
          );
          const differentPath = bytesToHex(
            encodeLegacyVariableIdentityInput(setId, `${originalPath}\0`),
          );

          expect(new Set([original, differentSet, differentPath]).size).toBe(3);
        }),
        { numRuns: 300 },
      );
    });

    it('property: changing either field produces a separated identity', async () => {
      await fc.assert(
        fc.asyncProperty(unicodeFieldArbitrary, unicodeFieldArbitrary, async (setId, originalPath) => {
          const [original, differentSet, differentPath] = await Promise.all([
            deriveLegacyVariableId(setId, originalPath),
            deriveLegacyVariableId(`\u0001${setId}`, originalPath),
            deriveLegacyVariableId(setId, `\u0001${originalPath}`),
          ]);

          expect(differentSet).not.toBe(original);
          expect(differentPath).not.toBe(original);
          expect(differentSet).not.toBe(differentPath);
        }),
        { numRuns: 200 },
      );
    });

    it('property: every digest uses the full unpadded base64url wire format', async () => {
      await fc.assert(
        fc.asyncProperty(unicodeFieldArbitrary, unicodeFieldArbitrary, async (setId, originalPath) => {
          const id = await deriveLegacyVariableId(setId, originalPath);

          expect(id).toMatch(/^var_[A-Za-z0-9_-]{43}$/);
          expect(id).not.toContain('=');
        }),
        { numRuns: 250 },
      );
    });
  });
});
