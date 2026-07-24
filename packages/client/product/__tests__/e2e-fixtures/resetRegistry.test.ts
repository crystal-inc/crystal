import { describe, expect, it, vi } from 'vitest';
import { createResetRegistry } from '@/features/e2e-fixtures/resetRegistry';

describe('E2E reset registry', () => {
  it('awaits a snapshot of registered participants and supports unregister', async () => {
    const registry = createResetRegistry();
    const order: string[] = [];
    const first = vi.fn(async () => {
      await Promise.resolve();
      order.push('first');
    });
    const second = vi.fn(() => {
      order.push('second');
    });
    registry.register(first);
    const unregisterSecond = registry.register(second);

    await registry.reset();
    unregisterSecond();
    await registry.reset();

    expect(order).toEqual(['first', 'second', 'first']);
  });
});
