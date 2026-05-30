import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { useInspirationRun } from '@/features/editor/core/hooks/useInspiration';

function resetStores() {
  useInspirationStore.getState().close();
  useAiAgentStore.setState({ lastInspirationSet: null });
}

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  resetStores();
});

/** Side-effect-only harness: mounts the run hook. */
function Harness() {
  useInspirationRun();
  return null;
}

describe('useInspirationRun', () => {
  it('opens a session for a freshly-stashed inspiration set', async () => {
    await renderWithDoc(<Harness />);

    act(() => {
      useAiAgentStore.setState({ lastInspirationSet: { mainFrameId: 'main-1' } });
    });

    const insp = useInspirationStore.getState();
    expect(insp.active).toBe(true);
    expect(insp.mainFrameId).toBe('main-1');
    // consumed once
    expect(useAiAgentStore.getState().lastInspirationSet).toBeNull();
  });

  it('opens once per stashed set (consume guard)', async () => {
    await renderWithDoc(<Harness />);

    const openSpy = vi.spyOn(useInspirationStore.getState(), 'open');

    act(() => {
      useAiAgentStore.setState({ lastInspirationSet: { mainFrameId: 'main-1' } });
      // Re-trigger the subscriber in the same tick — already consumed.
      useAiAgentStore.setState({ lastInspirationSet: null });
    });

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('main-1');

    openSpy.mockRestore();
  });

  it('does nothing when no set is stashed', async () => {
    await renderWithDoc(<Harness />);
    expect(useInspirationStore.getState().active).toBe(false);
  });
});
