import { beforeEach, describe, expect, it } from 'vitest';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';

describe('inspiration store', () => {
  beforeEach(() => {
    useInspirationStore.getState().close();
  });

  it('starts inactive and empty', () => {
    const state = useInspirationStore.getState();
    expect(state.active).toBe(false);
    expect(state.mainFrameId).toBe(null);
  });

  it('open() activates the session with the main frame id', () => {
    useInspirationStore.getState().open('frame-1');
    const state = useInspirationStore.getState();
    expect(state.active).toBe(true);
    expect(state.mainFrameId).toBe('frame-1');
  });

  it('close() resets to inactive and empty', () => {
    useInspirationStore.getState().open('frame-1');
    useInspirationStore.getState().close();
    const state = useInspirationStore.getState();
    expect(state.active).toBe(false);
    expect(state.mainFrameId).toBe(null);
  });
});
