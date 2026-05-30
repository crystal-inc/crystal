import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  useInspiration,
  useInspirationSelectionSync,
} from '@/features/editor/core/hooks/useInspiration';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

beforeEach(() => {
  useInspirationStore.setState({
    active: false,
    proposalIds: [],
    chosenId: null,
    baseX: 0,
  });
  useSelectionStore.setState({ selectedIds: new Set() });
});

describe('useInspirationSelectionSync', () => {
  it('chooses a proposal when it becomes the single selection in an active session', () => {
    useInspirationStore.getState().open({ proposalIds: ['a', 'b', 'c'], chosenId: 'a', baseX: 0 });
    renderHook(() => useInspirationSelectionSync());

    useSelectionStore.getState().select('b');

    expect(useInspirationStore.getState().chosenId).toBe('b');
  });

  it('does not change chosenId when a non-proposal id is selected', () => {
    useInspirationStore.getState().open({ proposalIds: ['a', 'b', 'c'], chosenId: 'a', baseX: 0 });
    renderHook(() => useInspirationSelectionSync());

    useSelectionStore.getState().select('zzz');

    expect(useInspirationStore.getState().chosenId).toBe('a');
  });

  it('does not change chosenId when the session is inactive', () => {
    // session inactive (default from beforeEach), but seed a chosenId to observe no-op
    useInspirationStore.setState({ active: false, proposalIds: ['a', 'b', 'c'], chosenId: 'a' });
    renderHook(() => useInspirationSelectionSync());

    useSelectionStore.getState().select('b');

    expect(useInspirationStore.getState().chosenId).toBe('a');
  });

  it('does not change chosenId when more than one node is selected', () => {
    useInspirationStore.getState().open({ proposalIds: ['a', 'b', 'c'], chosenId: 'a', baseX: 0 });
    renderHook(() => useInspirationSelectionSync());

    useSelectionStore.getState().setSelection(['b', 'c']);

    expect(useInspirationStore.getState().chosenId).toBe('a');
  });
});

describe('useInspiration', () => {
  it('returns the current inspiration state', () => {
    useInspirationStore.getState().open({ proposalIds: ['a', 'b', 'c'], chosenId: 'a', baseX: 12 });

    const { result } = renderHook(() => useInspiration());

    expect(result.current.active).toBe(true);
    expect(result.current.proposalIds).toEqual(['a', 'b', 'c']);
    expect(result.current.chosenId).toBe('a');
  });
});
