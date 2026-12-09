import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { createTokenId, type TokenId } from '../../src/tokens';
import { createTokenIdFrom } from '../../src/tokens/identity';

describe('token identity', () => {
  it('delegates its zero-argument production path to the shared generator', async () => {
    const sharedGenerateId = vi.fn(() => 'shared-generator:sentinel');
    vi.resetModules();
    vi.doMock('@repo/shared', () => ({ generateId: sharedGenerateId }));

    try {
      const identity = await import('../../src/tokens/identity');

      expect(identity.createTokenId()).toBe('shared-generator:sentinel');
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
          if (value === undefined)
            throw new Error('Generator called past deterministic sequence');
          return value;
        },
        calls: () => calls,
      };
    };
    const first = makeGenerator();
    const second = makeGenerator();

    const firstIds = sequence.map(() => createTokenIdFrom(first.generate));
    const secondIds = sequence.map(() => createTokenIdFrom(second.generate));

    expect(firstIds).toEqual(sequence);
    expect(secondIds).toEqual(firstIds);
    expect(first.calls()).toBe(sequence.length);
    expect(second.calls()).toBe(sequence.length);
  });

  it('creates unique opaque identities across a batch from the shared default', () => {
    const ids = Array.from({ length: 256 }, () => createTokenId());

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('supports consumers that treat identity as an opaque map key', () => {
    const id = createTokenId();
    const labelsById = new Map<TokenId, string>();

    labelsById.set(id, 'Primary color');

    expect(labelsById.get(id)).toBe('Primary color');
    expectTypeOf(id).toEqualTypeOf<TokenId>();
    expectTypeOf<TokenId>().toMatchTypeOf<string>();
    expectTypeOf<string>().not.toMatchTypeOf<TokenId>();

    const acceptsTokenId = (_tokenId: TokenId): void => {};
    // @ts-expect-error A plain string must not be accepted as an opaque TokenId.
    acceptsTokenId('raw-token-id');
  });
});
