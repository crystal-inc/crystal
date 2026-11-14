import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatZoomShortcut,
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

  it('formats zoom shortcuts for Apple and non-Apple platforms', () => {
    expect(formatZoomShortcut('+', 'Mozilla/5.0 (Macintosh)')).toBe('⌘+');
    expect(formatZoomShortcut('−', 'Mozilla/5.0 (iPhone)')).toBe('⌘−');
    expect(formatZoomShortcut('0', 'Mozilla/5.0 (Windows NT 10.0)')).toBe(
      'Ctrl0',
    );
    expect(formatZoomShortcut('+', 'Mozilla/5.0 (X11; Linux x86_64)')).toBe(
      'Ctrl+',
    );
  });

  it('uses the Properties surface for the compact view menu', () => {
    render(<ZoomPanel />);

    const panel = screen.getByRole('region', {
      name: 'View and zoom options',
    });
    expect(panel.id).toBe('zoom-panel');
    expect(panel.classList.contains('w-[220px]')).toBe(true);
    expect(panel.classList.contains('overflow-hidden')).toBe(true);
    expect(panel.classList.contains('p-1.5')).toBe(true);
    expect(panel.dataset.floatingContainer).toBe('true');
    expect(panel.dataset.tone).toBe('light');
    expect(panel.style.background).toBe('var(--floating-bg)');
    expect(panel.style.color).toBe('var(--floating-fg)');
    expect(panel.style.borderRadius).toBe('12px');

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      expect(button.classList.contains('h-8')).toBe(true);
      expect(button.classList.contains('w-full')).toBe(true);
      expect(button.classList.contains('rounded-lg')).toBe(true);
      expect(
        button.classList.contains('hover:bg-app-control-hover'),
      ).toBe(true);
    }

    for (const key of ['+', '−', '0']) {
      expect(
        screen
          .getByText(formatZoomShortcut(key))
          .classList.contains('text-foreground-subtle'),
      ).toBe(true);
    }

    const separator = panel.querySelector('div[aria-hidden="true"]');
    expect(separator?.classList.contains('bg-[var(--panel-separator)]')).toBe(
      true,
    );
  });

  it.each([
    ['Zoom in', zoomIn],
    ['Zoom out', zoomOut],
    ['Zoom to 100%', zoomTo100],
    ['Fit canvas', fitCanvas],
  ] as const)(
    'runs only the shared %s command and keeps the panel open',
    (label, command) => {
      render(<ZoomPanel />);

      fireEvent.click(screen.getByRole('button', { name: label }));

      expect(command).toHaveBeenCalledTimes(1);
      expect(command).toHaveBeenCalledWith(undefined);
      for (const otherCommand of [
        zoomIn,
        zoomOut,
        zoomTo100,
        fitCanvas,
        fitSelection,
      ]) {
        expect(otherCommand).toHaveBeenCalledTimes(
          otherCommand === command ? 1 : 0,
        );
      }
      expect(
        screen.getByRole('region', { name: 'View and zoom options' }),
      ).not.toBeNull();
    },
  );

  it('omits fit selection even if the selection changes while open', () => {
    render(<ZoomPanel />);

    expect(screen.queryByRole('button', { name: 'Fit selection' })).toBeNull();

    act(() => {
      useSelectionStore.getState().setSelection([nodeSceneTarget('node-1')]);
    });

    expect(screen.queryByRole('button', { name: 'Fit selection' })).toBeNull();
  });
});
