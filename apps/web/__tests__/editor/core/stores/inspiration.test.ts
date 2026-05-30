import { beforeEach, describe, expect, it } from 'vitest';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';

describe('inspiration store', () => {
  beforeEach(() => {
    useInspirationStore.setState({
      active: false,
      proposalIds: [],
      chosenId: null,
      baseX: 0,
    });
  });

  it('starts inactive and empty', () => {
    const state = useInspirationStore.getState();
    expect(state.active).toBe(false);
    expect(state.proposalIds).toEqual([]);
    expect(state.chosenId).toBe(null);
    expect(state.baseX).toBe(0);
  });

  it('open() activates the session with proposals, chosen, and baseX', () => {
    useInspirationStore.getState().open({
      proposalIds: ['a', 'b', 'c'],
      chosenId: 'a',
      baseX: 100,
    });
    const state = useInspirationStore.getState();
    expect(state.active).toBe(true);
    expect(state.proposalIds).toEqual(['a', 'b', 'c']);
    expect(state.chosenId).toBe('a');
    expect(state.baseX).toBe(100);
  });

  it('choose() updates chosenId when id is a proposal', () => {
    useInspirationStore.getState().open({
      proposalIds: ['a', 'b', 'c'],
      chosenId: 'a',
      baseX: 100,
    });
    useInspirationStore.getState().choose('b');
    expect(useInspirationStore.getState().chosenId).toBe('b');
  });

  it('choose() is a no-op when id is not a proposal', () => {
    useInspirationStore.getState().open({
      proposalIds: ['a', 'b', 'c'],
      chosenId: 'a',
      baseX: 100,
    });
    useInspirationStore.getState().choose('b');
    useInspirationStore.getState().choose('zzz');
    expect(useInspirationStore.getState().chosenId).toBe('b');
  });

  it('close() resets to inactive and empty', () => {
    useInspirationStore.getState().open({
      proposalIds: ['a', 'b', 'c'],
      chosenId: 'a',
      baseX: 100,
    });
    useInspirationStore.getState().close();
    const state = useInspirationStore.getState();
    expect(state.active).toBe(false);
    expect(state.proposalIds).toEqual([]);
    expect(state.chosenId).toBe(null);
    expect(state.baseX).toBe(0);
  });
});
