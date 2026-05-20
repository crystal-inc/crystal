import { describe, it, expect, vi } from 'vitest';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';

describe('SelectionHandler.setHitTestExclusion', () => {
  it('accepts and clears the exclusion callback', () => {
    const h = new SelectionHandler();
    const fn = vi.fn(() => new Set(['x']));
    expect(() => h.setHitTestExclusion(fn)).not.toThrow();
    expect(() => h.setHitTestExclusion(null)).not.toThrow();
  });
});
