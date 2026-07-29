import { beforeEach, describe, expect, it, vi } from 'vitest';

const { captureCanvasTextCreationDefaults } = vi.hoisted(() => ({
  captureCanvasTextCreationDefaults: vi.fn(),
}));

vi.mock(
  '@/features/editor/core/text-creation-defaults/captureCurrentTextCreationDefaults',
  () => ({ captureCanvasTextCreationDefaults }),
);

import { useSelectionStore } from '@/features/editor/core/stores/selection';

describe('selection text-default capture ownership', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selectedIds: new Set(),
      hoveredId: null,
      dropTargetFrameId: null,
      editingPathId: null,
    });
    captureCanvasTextCreationDefaults.mockClear();
  });

  it('captures a user-owned selection change', () => {
    useSelectionStore.getState().setSelection(['text-a']);

    expect(captureCanvasTextCreationDefaults).toHaveBeenCalledOnce();
    expect([
      ...captureCanvasTextCreationDefaults.mock.calls[0]![0],
    ]).toEqual(['text-a']);
  });

  it('restores history-owned selection without sampling text defaults', () => {
    useSelectionStore.getState().restoreSelection(['text-a']);

    expect([...useSelectionStore.getState().selectedIds]).toEqual(['text-a']);
    expect(captureCanvasTextCreationDefaults).not.toHaveBeenCalled();
  });
});
