import { renderHook, act } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { useInspiration } from '@/features/editor/core/hooks/useInspiration';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { INSPIRATION_RAIL_KEY } from '@/features/editor/core/operations/interactive/closeInspiration';

beforeEach(() => {
  useInspirationStore.getState().close();
  useAiAgentStore.setState({ controller: null });
});

afterEach(() => {
  useInspirationStore.getState().close();
  useAiAgentStore.setState({ controller: null });
  vi.restoreAllMocks();
});

describe('useInspiration', () => {
  it('exposes the active flag', () => {
    useInspirationStore.getState().open('main-1');

    const { result } = renderHook(() => useInspiration());

    expect(result.current.active).toBe(true);
  });

  it('close() aborts the run, clears the rail marker, and resets the store', () => {
    const controller = new AbortController();
    useAiAgentStore.setState({ controller });
    useInspirationStore.getState().open('main-1');

    const setLocalKey = vi.spyOn(presenceProvider, 'setLocalKey');

    const { result } = renderHook(() => useInspiration());

    act(() => result.current.close());

    // 1. Agent run aborted.
    expect(controller.signal.aborted).toBe(true);
    // 2. Rail marker cleared.
    expect(setLocalKey).toHaveBeenCalledWith(INSPIRATION_RAIL_KEY, null);
    // 3. Store reset.
    expect(useInspirationStore.getState().active).toBe(false);
    expect(useInspirationStore.getState().mainFrameId).toBe(null);
  });

  it('close() is idempotent — safe to call when inactive (no controller)', () => {
    const setLocalKey = vi.spyOn(presenceProvider, 'setLocalKey');

    const { result } = renderHook(() => useInspiration());

    expect(() => act(() => result.current.close())).not.toThrow();
    expect(setLocalKey).toHaveBeenCalledWith(INSPIRATION_RAIL_KEY, null);
    expect(useInspirationStore.getState().active).toBe(false);
  });
});
