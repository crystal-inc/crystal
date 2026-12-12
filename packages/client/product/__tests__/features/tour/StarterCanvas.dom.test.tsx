import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import {
  StarterCanvas,
  useOpeningStarterCanvas,
} from '@/features/tour/starter/StarterCanvas';
import {
  requestStarterCanvas,
  settleStarterCanvas,
  useWelcomeCanvas,
} from '@/features/tour/starter/starterCanvasRequest';
import {
  DEFAULT_CANVAS_PREFERENCES,
  programsAnimate,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

const welcome = vi.hoisted(() => ({
  prepare: vi.fn<() => Promise<File>>(),
  importFile: vi.fn<(file: File) => Promise<string | null>>(),
}));
vi.mock('@/features/tour/starter/prepareWelcomeCanvas', () => ({
  prepareWelcomeCanvas: welcome.prepare,
}));
vi.mock('@/features/tour/starter/warmEditor', () => ({ warmEditor: vi.fn() }));
vi.mock('@/features/crystal-file', () => ({
  useCrystalImport: (
    _location: unknown,
    onImported: (workspaceId: string) => void,
  ) => ({
    pick: vi.fn(),
    importFile: async (file: File) => {
      const opened = await welcome.importFile(file);
      if (opened) onImported(opened);
      return opened;
    },
  }),
}));
vi.mock(
  '@/features/workspace-dashboard/dashboard/components/BarImportMenu',
  async () => {
    const { useNavigation: navigation } =
      await import('@/navigation/RouterProvider');
    return {
      useImportDestination: () => {
        const { navigate } = navigation();
        return {
          target: { location: { kind: 'draft', userId: 'ada' } },
          openEditor: (workspaceId: string) =>
            navigate({ screen: 'editor', workspaceId }),
        };
      },
    };
  },
);

/** Every screen the product drew, in order, as `AppRoutes` chooses it. */
const drawn: string[] = [];

function Product() {
  const opening = useOpeningStarterCanvas();
  const { route, navigate } = useNavigation();
  const screenName = opening
    ? 'opening'
    : route.screen === 'editor'
      ? `editor:${route.workspaceId}`
      : route.screen;
  drawn.push(screenName);
  const live = useCanvasPreferencesStore(programsAnimate);
  return (
    <>
      <StarterCanvas />
      <p data-testid='screen'>{screenName}</p>
      <p data-testid='live'>{String(live)}</p>
      <p data-testid='welcome'>{useWelcomeCanvas() ?? ''}</p>
      <button
        type='button'
        onClick={() => navigate({ screen: 'editor', workspaceId: 'other' })}
      >
        Other file
      </button>
    </>
  );
}

const shownScreen = () => screen.getByTestId('screen').textContent;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  drawn.length = 0;
  welcome.prepare.mockReset();
  welcome.importFile.mockReset();
  useCanvasPreferencesStore.setState({
    ...DEFAULT_CANVAS_PREFERENCES,
    programAnimation: false,
    programAnimationHeld: false,
  });
});
afterEach(() => {
  act(() => settleStarterCanvas());
  cleanup();
});

describe('opening the welcome canvas after the onboarding', () => {
  it('goes straight from the onboarding to the canvas, never drawing the dashboard', async () => {
    let finishImport!: (id: string) => void;
    welcome.prepare.mockResolvedValue(new File([], 'Welcome.crystal'));
    welcome.importFile.mockReturnValue(
      new Promise((resolve) => (finishImport = resolve)),
    );
    // The request lands in the same turn as the onboarding ends, before the product draws.
    requestStarterCanvas('ada');
    render(<Product />, { wrapper: RouterProvider });
    expect(shownScreen()).toBe('opening');
    await waitFor(() => expect(welcome.importFile).toHaveBeenCalledOnce());
    expect(shownScreen()).toBe('opening');

    await act(async () => finishImport('welcome-file'));
    await waitFor(() => expect(shownScreen()).toBe('editor:welcome-file'));
    expect(drawn).not.toContain('dashboard');
    expect(new Set(drawn)).toEqual(new Set(['opening', 'editor:welcome-file']));
  });

  it('falls back to the dashboard when the canvas cannot be built', async () => {
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {});
    welcome.prepare.mockRejectedValue(new Error('offline'));
    requestStarterCanvas('ada');
    render(<Product />, { wrapper: RouterProvider });
    await waitFor(() => expect(shownScreen()).toBe('dashboard'));
    expect(welcome.importFile).not.toHaveBeenCalled();
    failure.mockRestore();
  });

  it('shows the product as it is when nothing was requested', () => {
    render(<Product />, { wrapper: RouterProvider });
    expect(shownScreen()).toBe('dashboard');
    expect(welcome.prepare).not.toHaveBeenCalled();
  });
});

describe('Live mode on the welcome canvas', () => {
  it('plays programs on the welcome canvas only, and keeps the saved mode for other files', async () => {
    welcome.prepare.mockResolvedValue(new File([], 'Welcome.crystal'));
    welcome.importFile.mockResolvedValue('welcome-file');
    requestStarterCanvas('ada');
    render(<Product />, { wrapper: RouterProvider });
    await waitFor(() => expect(shownScreen()).toBe('editor:welcome-file'));
    await waitFor(() =>
      expect(screen.getByTestId('welcome').textContent).toBe('welcome-file'),
    );
    expect(screen.getByTestId('live').textContent).toBe('true');
    // Not saved: the user's own Static choice stays theirs.
    expect(useCanvasPreferencesStore.getState().programAnimation).toBe(false);

    act(() => screen.getByRole('button', { name: 'Other file' }).click());
    expect(shownScreen()).toBe('editor:other');
    expect(screen.getByTestId('live').textContent).toBe('false');
  });

  it('gives way to a mode the user picks on the welcome canvas', async () => {
    welcome.prepare.mockResolvedValue(new File([], 'Welcome.crystal'));
    welcome.importFile.mockResolvedValue('welcome-file');
    requestStarterCanvas('ada');
    render(<Product />, { wrapper: RouterProvider });
    await waitFor(() =>
      expect(screen.getByTestId('live').textContent).toBe('true'),
    );
    act(() => useCanvasPreferencesStore.getState().setProgramAnimation(false));
    expect(screen.getByTestId('live').textContent).toBe('false');
  });
});
