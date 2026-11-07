import userEvent from '@testing-library/user-event';
import {
  OPENING_MILESTONES,
  beginOpening,
  markOpening,
  resetOpeningProgressForTests,
} from '@/features/editor/core/opening/openingProgress';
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
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  DARK_WORK_SURFACE_COLOR,
  DEFAULT_WORK_SURFACE_COLOR,
} from '@/shared/work-surface';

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

  it('shows the canvas alone: no stand-in toolbar, panels or layers', () => {
    render(<EditorLoadingSurface onBack={() => {}} />);
    const surface = screen.getByRole('status', { name: 'Opening file' });

    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'Workspace actions' }),
    ).toBeNull();
    expect(screen.queryByText('Layers')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show inspector' })).toBeNull();
    // The way back is the one control on it.
    expect(
      [...surface.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['Go to dashboard']);
    // The canvas pane carries the opening bar.
    expect(surface.querySelector('.origin-left')).not.toBeNull();
  });

  it('sweeps the unfilled bar so a pause never reads as frozen, except under reduced motion', () => {
    render(<EditorLoadingSurface onBack={() => {}} />);
    const shimmer = screen
      .getByRole('status', { name: 'Opening file' })
      .querySelector('[data-opening-shimmer]');

    expect(shimmer).not.toBeNull();
    // The sweep runs on the track, under the fill that covers the done part.
    expect(shimmer!.classList.contains('editor-opening-shimmer')).toBe(true);
    expect(shimmer!.nextElementSibling?.classList.contains('origin-left')).toBe(
      true,
    );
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

  it('uses the themed canvas background before and after the editor mounts', () => {
    const { preference, setTheme, setPreference } = useAppThemeStore.getState();
    const { container } = render(
      <>
        <EditorLoadingSurface onBack={() => {}} />
        <MainCanvasLoadingPlaceholder />
      </>,
    );
    const backgrounds = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[aria-label="Loading canvas"]',
        ),
        (placeholder) => placeholder.style.backgroundColor,
      );
    const expected = document.createElement('div').style;
    try {
      act(() => setTheme('light'));
      expected.backgroundColor = DEFAULT_WORK_SURFACE_COLOR;
      expect(backgrounds()).toEqual(Array(2).fill(expected.backgroundColor));
      act(() => setTheme('dark'));
      expected.backgroundColor = DARK_WORK_SURFACE_COLOR;
      expect(backgrounds()).toEqual(Array(2).fill(expected.backgroundColor));
    } finally {
      act(() => setPreference(preference));
    }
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

  it('fills its loading bar as the file opens, fully only once it has painted', () => {
    resetOpeningProgressForTests();
    beginOpening('w');
    render(<MainCanvasLoadingPlaceholder workspaceId='w' />);
    const placeholder = screen.getByRole('status', { name: 'Loading canvas' });
    const fill = placeholder.querySelector<HTMLElement>('.origin-left');
    const scale = () =>
      Number(/scaleX\(([^)]+)\)/.exec(fill!.style.transform)?.[1] ?? NaN);

    expect(fill).not.toBeNull();
    // Decoration under the placeholder's own announcement.
    expect(fill!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(scale()).toBeLessThan(1);

    for (const milestone of OPENING_MILESTONES.slice(0, -1)) {
      act(() => markOpening('w', milestone));
      expect(scale()).toBeGreaterThan(0);
      expect(scale()).toBeLessThan(1);
    }
    act(() => markOpening('w', 'painted'));
    expect(scale()).toBe(1);

    // It goes with the placeholder, in the same fade.
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }),
    );
    act(() => useRendererStatusStore.getState().markFirstFramePainted());
    expect(placeholder.classList.contains('opacity-0')).toBe(true);
    fireEvent.transitionEnd(placeholder);
    expect(fill!.isConnected).toBe(false);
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
