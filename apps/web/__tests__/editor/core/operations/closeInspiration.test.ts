import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeInspiration,
  INSPIRATION_RAIL_KEY,
} from '@/features/editor/core/operations/interactive/closeInspiration';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('closeInspiration', () => {
  it('clears the inspiration rail presence marker', () => {
    const setLocalKey = vi.spyOn(presenceProvider, 'setLocalKey');

    closeInspiration();

    expect(setLocalKey).toHaveBeenCalledWith(INSPIRATION_RAIL_KEY, null);
  });

  it('is idempotent — safe to call repeatedly', () => {
    expect(() => {
      closeInspiration();
      closeInspiration();
    }).not.toThrow();
  });
});
