/**
 * `useAiToolbarState.aiActive` is the toolbar-facing view of the single AI-mode
 * source of truth in the aiAgent store. Toggling it from the hook flips the
 * store flag (which `stateProvider.getTheme()` reads to turn the selection
 * purple), and an external store change reflects back into the hook.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAiToolbarState } from '@/features/editor/ui/toolbar/hooks/useAiToolbarState';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

describe('useAiToolbarState — AI mode single source of truth', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ aiMode: false });
  });

  it('reflects the store flag in aiActive', () => {
    const { result } = renderHook(() => useAiToolbarState());
    expect(result.current.aiActive).toBe(false);

    act(() => useAiAgentStore.getState().setAiMode(true));
    expect(result.current.aiActive).toBe(true);
  });

  it('toggleAi flips the store flag', () => {
    const { result } = renderHook(() => useAiToolbarState());

    act(() => result.current.toggleAi());
    expect(useAiAgentStore.getState().aiMode).toBe(true);
    expect(result.current.aiActive).toBe(true);

    act(() => result.current.toggleAi());
    expect(useAiAgentStore.getState().aiMode).toBe(false);
    expect(result.current.aiActive).toBe(false);
  });
});
