import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureActiveTextCreationDefaults = vi.hoisted(() => vi.fn());

vi.mock(
  '@/features/editor/core/text-creation-defaults/captureCurrentTextCreationDefaults',
  () => ({ captureActiveTextCreationDefaults }),
);

import { useEditingStore } from '@/features/editor/core/stores/editing';

describe('editing exit capture by entry source', () => {
  beforeEach(() => {
    captureActiveTextCreationDefaults.mockReset();
    useEditingStore.setState({
      nodeId: null,
      lastEntrySource: null,
      pendingTextCreationDefaults: null,
      pendingTextEntrySelection: null,
    });
  });

  it('captures defaults when silently exiting user-entered editing', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });

    useEditingStore.getState().exitEditingSilently();

    expect(captureActiveTextCreationDefaults).toHaveBeenCalledTimes(1);
    expect(useEditingStore.getState().nodeId).toBeNull();
  });

  it('does not capture defaults when clearing a passively restored editing shell', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'yjs',
    });

    useEditingStore.getState().exitEditingSilently();

    expect(captureActiveTextCreationDefaults).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });
});
