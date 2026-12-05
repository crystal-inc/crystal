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
  });
});

afterEach(() => {
  // Tear down any leftover React trees so listeners from previous tests
  // (each mounts its own renderHook) stop firing into the next.
  cleanup();
});

describe('usePageChangeExitEditing', () => {
  it('ends editing only on a real page change while mounted', () => {
    useEditingStore.setState({ nodeId: 'text-A' });
    const { unmount } = renderHook(() => usePageChangeExitEditing());
    expect(useEditingStore.getState().nodeId).toBe('text-A');

    useEditingStore.setState({ nodeId: 'text-B' });
    useActivePageStore.getState().setActivePageId('page-1');
    expect(useEditingStore.getState().nodeId).toBe('text-B');

    useActivePageStore.getState().setActivePageId('page-2');
    expect(useEditingStore.getState().nodeId).toBeNull();

    unmount();
    useEditingStore.setState({ nodeId: 'text-C' });
    useActivePageStore.getState().setActivePageId('page-3');
    expect(useEditingStore.getState().nodeId).toBe('text-C');
  });
});
