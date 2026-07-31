import { beforeEach, describe, expect, it, vi } from 'vitest';

const { captureCanvasTextCreationProperties } = vi.hoisted(() => ({
  captureCanvasTextCreationProperties: vi.fn(),
}));

vi.mock(
  '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties',
  () => ({ captureCanvasTextCreationProperties }),
);

import { useSelectionStore } from '@/features/editor/core/stores/selection';

describe('selection text-property capture ownership', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selectedIds: new Set(),
      hoveredId: null,
      dropTargetFrameId: null,
      editingPathId: null,
    });
    captureCanvasTextCreationProperties.mockClear();
  });

  it('captures a user-owned selection change', () => {
    useSelectionStore.getState().setSelection(['text-a']);

    expect(captureCanvasTextCreationProperties).toHaveBeenCalledOnce();
    expect([
      ...captureCanvasTextCreationProperties.mock.calls[0]![0],
    ]).toEqual(['text-a']);
  });

  it('restores history-owned selection without sampling text properties', () => {
    useSelectionStore.getState().restoreSelection(['text-a']);

    expect([...useSelectionStore.getState().selectedIds]).toEqual(['text-a']);
    expect(captureCanvasTextCreationProperties).not.toHaveBeenCalled();
  });
});
