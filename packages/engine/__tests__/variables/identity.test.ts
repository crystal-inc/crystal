import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { createVariableId, type VariableId } from '../../src/variables';
import { createVariableIdFrom } from '../../src/variables/identity';

describe('variable identity', () => {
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

  it('creates unique opaque identities across a batch from the shared default', () => {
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
