import userEvent from '@testing-library/user-event';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorLoadingSurface } from '@/features/editor/templates/primary/EditorLoadingSurface';
import { MainCanvasLoadingPlaceholder } from '@/features/editor/templates/primary/MainCanvasLoadingPlaceholder';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import { APP_SHELL_BAR_HEIGHT, WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import { installSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';

afterEach(cleanup);

describe('EditorLoadingSurface', () => {
  it('reads only the selected native library picture when document ids coincide', async () => {
    const reference = {
      workspaceId: 'same-id',
      origin: {
        kind: 'local' as const,
        accountId: 'reader',
        libraryId: 'selected-library',
      },
    };
    const read = vi.fn(async () => null);
    const release = installSceneMirrorStore({
      read,
      write: async () => {},
      writeView: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface
        onBack={() => {}}
        workspaceId='same-id'
        reference={reference}
      />,
    );
    try {
      await vi.waitFor(() =>
        expect(read).toHaveBeenCalledWith(
          workspaceViewIdentity('same-id', reference).key,
        ),
      );
      expect(read).not.toHaveBeenCalledWith('same-id');
    } finally {
      view.unmount();
      release();
    }
  });

  it('announces loading once and keeps only the way back available', async () => {
    const onBack = vi.fn();
    render(<EditorLoadingSurface onBack={onBack} />);

    const surface = screen.getByRole('status', { name: 'Opening file' });
    // The canvas pane is decoration under the single loading announcement.
    expect(screen.getAllByRole('status')).toEqual([surface]);
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Workspace actions' })).toBeNull();
    expect(screen.queryByText('Layers')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show inspector' })).toBeNull();
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    expect(Array.from(surface.querySelectorAll('button'))).toEqual([back]);

    const workSurface = [...surface.querySelectorAll<HTMLElement>('div')].find(
      (element) => element.style.top === `${APP_SHELL_BAR_HEIGHT}px`,
    );

    expect(workSurface).toBeDefined();
    expect(workSurface!.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(workSurface!.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);

    await userEvent.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe('MainCanvasLoadingPlaceholder', () => {
  beforeEach(() => {
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
  });

  it('covers the canvas until the renderer reports the first painted frame', () => {
    render(<MainCanvasLoadingPlaceholder />);
    const placeholder = screen.getByRole('status', { name: 'Loading canvas' });
    expect(placeholder.classList.contains('pointer-events-none')).toBe(true);

    // Ready is engine initialization — nothing is drawn yet.
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }),
    );
    expect(screen.getByRole('status', { name: 'Loading canvas' })).toBe(
      placeholder,
    );

    act(() => useRendererStatusStore.getState().markFirstFramePainted());
    expect(screen.queryByRole('status', { name: 'Loading canvas' })).toBeNull();
    // It fades rather than vanishing, then leaves the tree.
    expect(placeholder.classList.contains('opacity-0')).toBe(true);
    expect(placeholder.classList.contains('duration-150')).toBe(true);
    expect(
      placeholder.classList.contains('motion-reduce:transition-none'),
    ).toBe(true);
    expect(placeholder.isConnected).toBe(true);

    fireEvent.transitionEnd(placeholder);
    expect(placeholder.isConnected).toBe(false);
  });

  it('gives way to the fatal overlay when the renderer cannot run', () => {
    render(<MainCanvasLoadingPlaceholder />);

    act(() =>
      useRendererStatusStore
        .getState()
        .setRendererStatus({ kind: 'fatal', reason: 'no WebGL' }),
    );
    expect(screen.queryByRole('status', { name: 'Loading canvas' })).toBeNull();
  });
});
