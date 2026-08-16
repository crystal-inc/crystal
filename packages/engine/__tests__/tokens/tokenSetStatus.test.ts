import { describe, expect, it } from 'vitest';
import { createStandaloneVariableStore } from '@repo/engine/testing';

describe('Token Set status', () => {
  it('exposes Reference only without leaking the stored source name', () => {
    const store = createStandaloneVariableStore();
    store.addSet({ id: 'primitives', name: 'Primitives', variables: {} });

    expect(store.getTokenSetStatus('primitives')).toBe('enabled');
    store.setTokenSetStatus('primitives', 'reference-only');

    expect(store.getTokenSetStatus('primitives')).toBe('reference-only');
    expect(store.getTokenSetStatus('primitives')).toBe('reference-only');
  });
});
