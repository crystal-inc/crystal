/**
 * usePageChangeExitEditing should:
 *  - NOT call exitEditing on first mount (subscribe doesn't fire on subscribe).
 *  - Call exitEditing when activePageId transitions to a different value.
 *  - NOT call exitEditing for unrelated store updates that keep the same id.
 *  - Stop firing once the consumer unmounts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { usePageChangeExitEditing } from '@/features/editor/core/workspace/usePageChangeExitEditing';

beforeEach(() => {
  useActivePageStore.setState({ activePageId: 'page-1' });
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
    cursorVisible: true,
  });
});

afterEach(() => {
  // Tear down any leftover React trees so listeners from previous tests
  // (each mounts its own renderHook) stop firing into the next.
  cleanup();
});

describe('usePageChangeExitEditing', () => {
  it('does not call exitEditing on first mount', () => {
    useEditingStore.setState({ nodeId: 'text-A' });
    renderHook(() => usePageChangeExitEditing());
    // Subscribed but no transition fired yet — editing state is unchanged.
    expect(useEditingStore.getState().nodeId).toBe('text-A');
  });

  it('calls exitEditing when activePageId changes', () => {
    renderHook(() => usePageChangeExitEditing());
    useEditingStore.setState({ nodeId: 'text-A' });

    useActivePageStore.getState().setActivePageId('page-2');

    expect(useEditingStore.getState().nodeId).toBeNull();
  });

  it('does not call exitEditing when activePageId is set to the same value', () => {
    renderHook(() => usePageChangeExitEditing());
    useEditingStore.setState({ nodeId: 'text-B' });

    // Same id — guard inside the hook rejects the transition.
    useActivePageStore.getState().setActivePageId('page-1');

    expect(useEditingStore.getState().nodeId).toBe('text-B');
  });

  it('unsubscribes on unmount', () => {
    const { unmount } = renderHook(() => usePageChangeExitEditing());
    unmount();

    useEditingStore.setState({ nodeId: 'text-C' });
    useActivePageStore.getState().setActivePageId('page-3');

    // After unmount the hook's listener is gone; editing state stays intact.
    expect(useEditingStore.getState().nodeId).toBe('text-C');
  });
});
