import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ZoomPanel,
} from '@/features/editor/templates/primary/ZoomPanel';
import {
  fitCanvas,
  fitSelection,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@repo/engine/scene';

vi.mock('@/features/editor/core/operations/viewport/zoomActions', () => ({
  fitCanvas: vi.fn(),
  fitSelection: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  zoomTo100: vi.fn(),
}));

describe('ZoomPanel', () => {
  afterEach(() => {
    cleanup();
    useSelectionStore.getState().clearSelection();
    vi.clearAllMocks();
  });

  it('runs each shared zoom command once and keeps the panel open', () => {
    render(<ZoomPanel />);
    const panel = screen.getByRole('region', { name: 'View and zoom options' });
    const commands = [
      ['Zoom in', zoomIn],
      ['Zoom out', zoomOut],
      ['Zoom to 100%', zoomTo100],
      ['Fit canvas', fitCanvas],
    ] as const;

    for (const [label, command] of commands) {
      fireEvent.click(screen.getByRole('button', { name: label }));

      expect(command).toHaveBeenCalledTimes(1);
      for (const [, otherCommand] of commands) {
        expect(otherCommand).toHaveBeenCalledTimes(
          otherCommand === command ? 1 : 0,
        );
      }
      expect(fitSelection).not.toHaveBeenCalled();
      expect(
        screen.getByRole('region', { name: 'View and zoom options' }),
      ).toBe(panel);
      vi.clearAllMocks();
    }
  });

  it('omits fit selection even if the selection changes while open', () => {
    render(<ZoomPanel />);

    expect(screen.queryByRole('button', { name: 'Fit selection' })).toBeNull();

    act(() => {
      useSelectionStore.getState().setSelection([nodeSceneTarget('node-1')]);
    });

    expect(screen.queryByRole('button', { name: 'Fit selection' })).toBeNull();
  });
});
