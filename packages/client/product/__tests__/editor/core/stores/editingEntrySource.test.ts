import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureActiveTextCreationProperties = vi.hoisted(() => vi.fn());

vi.mock(
  '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties',
  () => ({ captureActiveTextCreationProperties }),
);

import { useEditingStore } from '@/features/editor/core/stores/editing';

describe('editing exit capture by entry source', () => {
  beforeEach(() => {
    captureActiveTextCreationProperties.mockReset();
    useEditingStore.setState({
      nodeId: null,
      lastEntrySource: null,
      pendingTextCreationProperties: null,
      pendingTextEntrySelection: null,
    });
  });

  it('captures defaults when silently exiting user-entered editing', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });

    useEditingStore.getState().exitEditingSilently();

    expect(captureActiveTextCreationProperties).toHaveBeenCalledTimes(1);
    expect(useEditingStore.getState().nodeId).toBeNull();
  });

  it('does not capture defaults when clearing a passively restored editing shell', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'yjs',
    });

    useEditingStore.getState().exitEditingSilently();

    expect(captureActiveTextCreationProperties).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });
});
