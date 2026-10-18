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

afterEach(cleanup);

describe('EditorLoadingSurface', () => {
  it('is the one announced loading state while a file opens', () => {
    render(<EditorLoadingSurface onBack={() => {}} />);

    expect(screen.getByRole('status', { name: 'Opening file' })).toBeTruthy();
    // The canvas pane inside it is decoration under that one announcement.
    expect(screen.queryByRole('status', { name: 'Loading canvas' })).toBeNull();
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('keeps the dashboard reachable while the file opens', async () => {
    const onBack = vi.fn();
    render(<EditorLoadingSurface onBack={onBack} />);

    await userEvent.click(
      screen.getByRole('button', { name: 'Go to dashboard' }),
    );
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('lays the work surface out on the shell metrics the editor uses', () => {
    render(<EditorLoadingSurface onBack={() => {}} />);
    const surface = screen.getByRole('status', { name: 'Opening file' });
    const workSurface = [...surface.querySelectorAll<HTMLElement>('div')].find(
      (element) => element.style.top === `${APP_SHELL_BAR_HEIGHT}px`,
    );

    expect(workSurface).toBeDefined();
    expect(workSurface!.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(workSurface!.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
  });

  it('stops pulsing for readers who asked for reduced motion', () => {
    render(<EditorLoadingSurface onBack={() => {}} />);
    const pulsing = screen
      .getByRole('status', { name: 'Opening file' })
      .querySelectorAll('.animate-pulse');

    expect(pulsing.length).toBeGreaterThan(0);
    for (const element of pulsing) {
      expect(element.classList.contains('motion-reduce:animate-none')).toBe(
        true,
      );
    }
  });
});

describe('MainCanvasLoadingPlaceholder', () => {
  beforeEach(() => {
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
  });

  it('covers the canvas until the renderer reports the first painted frame', () => {
    render(<MainCanvasLoadingPlaceholder />);
    const placeholder = screen.getByRole('status', { name: 'Loading canvas' });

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

  it('never blocks the pointer from the canvas underneath', () => {
    render(<MainCanvasLoadingPlaceholder />);

    expect(
      screen
        .getByRole('status', { name: 'Loading canvas' })
        .classList.contains('pointer-events-none'),
    ).toBe(true);
  });
});
