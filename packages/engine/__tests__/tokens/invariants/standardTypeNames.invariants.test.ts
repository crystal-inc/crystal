import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  serializeTokenStoreToStandard,
} from '@repo/engine/tokens';
import { COMPILED_TOKEN_REGISTRY } from '../../../src/tokens/registry';
import { resolveStandardTokenType } from '../../../src/tokens/registryCompiler';
import { STANDARD_TYPE_NORMALIZATION } from '../../../src/tokens/standardTypeNames';
import type { Token, TokenId, TokenType } from '../../../src/tokens/types';
import {
  aliasSpellings,
  canonicalSpellings,
  targetsOf,
} from './_standardTypeNames';

/**
 * Invariants of the ONE alias table. These hold over the table as data, so an
 * alias added tomorrow is covered by the entry alone.
 */

describe('standard type normalization', () => {
  it.prop([fc.constantFrom(...aliasSpellings())])(
    'resolves every accepted alias to exactly one registered Token type',
    (spelling) => {
      const resolution = STANDARD_TYPE_NORMALIZATION[spelling]!;
      if (resolution.kind === 'retired') {
        expect(
          resolveStandardTokenType(COMPILED_TOKEN_REGISTRY, spelling),
        ).toMatchObject({ kind: 'retired' });
        return;
      }
      const targets = targetsOf(resolution);
      expect(targets.length).toBeGreaterThan(0);
      for (const target of targets) {
        expect(COMPILED_TOKEN_REGISTRY.byType.has(target)).toBe(true);
      }
      // A by-value alias picks by the value; every other alias is total.
      const lookup = resolveStandardTokenType(
        COMPILED_TOKEN_REGISTRY,
        spelling,
        { dimensional: false },
      );
      expect(lookup.kind).toBe('definition');
      expect(targets).toContain(
        lookup.kind === 'definition' ? lookup.definition.type : 'unreachable',
      );
    },
  );

  it.prop([fc.constantFrom(...aliasSpellings())])(
    'never lets an alias shadow a canonical `$type` the registry emits',
    (spelling) => {
      expect(canonicalSpellings().has(spelling)).toBe(false);
    },
  );

  it('declares each accepted spelling exactly once', () => {
    const spellings = aliasSpellings();
    expect(new Set(spellings).size).toBe(spellings.length);
  });
});

/** Every Token type the registry can build a default value for. */
function typesWithDefaults(): TokenType[] {
  return COMPILED_TOKEN_REGISTRY.definitions
    .filter(({ defaultValue }) => defaultValue !== undefined)
    .map(({ type }) => type as TokenType);
}

describe('standard projection round-trip', () => {
  it.prop([fc.constantFrom(...typesWithDefaults())])(
    'the `$type` we export re-imports to the type we exported',
    (type) => {
      const definition = COMPILED_TOKEN_REGISTRY.byType.get(type)!;
      const source = createStandaloneTokenStore();
      const tokenId = 'round-trip' as TokenId;
      const token: Token = {
        id: tokenId,
        setId: 'set',
        path: 'round.trip',
        name: 'round.trip',
        type,
        value: definition.defaultValue!,
      };
      source.addSet({ id: 'set', name: 'Set', tokens: { [tokenId]: token } });

      const exported = serializeTokenStoreToStandard(source);
      const target = createStandaloneTokenStore();
      const prepared = prepareStandardTokenStoreImport(
        target,
        structuredClone(exported),
        'replace',
      );
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(applyPreparedTokenStoreImport(target, prepared.value).ok).toBe(
        true,
      );

      const roundTripped = [...target.getSets().values()]
        .flatMap((set) => [...set.tokens.values()])
        .find((candidate) => candidate.path === 'round.trip');
      expect(roundTripped?.type).toBe(type);
      expect(serializeTokenStoreToStandard(target)).toEqual(exported);
    },
  );
});
