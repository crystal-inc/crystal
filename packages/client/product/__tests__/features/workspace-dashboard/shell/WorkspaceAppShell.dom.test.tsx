import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceAppShell } from '@/features/workspace-dashboard';
import {
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  HISTORY_PANEL_DEFAULT_WIDTH,
  NAVIGATION_PANEL_DEFAULT_WIDTH,
} from '@/shared/app-shell';
import { RouterProvider } from '@/navigation/RouterProvider';

const navigation = vi.hoisted(() => ({
  route: { screen: 'agent' } as const,
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));
const useNavigation = vi.hoisted(() => vi.fn(() => navigation));

vi.mock('@/navigation/RouterProvider', () => ({
  RouterProvider: ({ children }: { children: React.ReactNode }) => children,
  useNavigation,
}));

vi.mock('@/features/workspace-catalog', () => ({
  useCurrentTeam: () => ({
    data: undefined,
    isPending: false,
    isError: true,
  }),
  useProjects: () => ({
    data: [],
    isPending: false,
    isError: false,
  }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

function DashboardShell() {
  return (
    <RouterProvider>
      <WorkspaceAppShell
        sidebar={
          <>
            <AppShell.LeftPanel.Titlebar />
            <nav aria-label='Workspace'>Navigation</nav>
          </>
        }
        titlebar={
          <AppShell.TopBar aria-label='Workspace titlebar'>
            <h1>Agent</h1>
          </AppShell.TopBar>
        }
      >
        <section
          aria-label='Agent'
          className='flex h-full min-h-0 w-full flex-col'
        >
          <div className='min-h-0 flex-1 overflow-y-auto'>Agent content</div>
        </section>
      </WorkspaceAppShell>
    </RouterProvider>
  );
}

describe('WorkspaceAppShell', () => {
  it('starts with compact navigation and the empty right panel collapsed', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });

    expect(
      within(left)
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe(String(NAVIGATION_PANEL_DEFAULT_WIDTH));
    expect(
      screen.queryByRole('complementary', { name: 'Side panel' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show side panel' }));

    const right = screen.getByRole('complementary', { name: 'Side panel' });
    expect(
      within(right)
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe(String(HISTORY_PANEL_DEFAULT_WIDTH));
  });

  it('composes the page and empty right panel inside one shared work surface', async () => {
    const user = userEvent.setup();
    const { container } = render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Show side panel' }));

    const main = screen.getByRole('main');
    const workSurfaces = main.querySelectorAll<HTMLElement>(
      '[data-work-surface]',
    );
    const workSurface = workSurfaces[0];
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });
    const right = screen.getByRole('complementary', { name: 'Side panel' });

    expect(
      screen.getByRole('region', { name: 'Workspace dashboard' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('complementary', { name: 'Workspace navigation' }),
    ).toBeTruthy();
    expect(titlebar).toBeTruthy();
    expect(workSurfaces).toHaveLength(1);
    expect(
      screen
        .getByRole('banner', { name: 'Workspace titlebar' })
        .contains(screen.getByRole('heading', { level: 1, name: 'Agent' })),
    ).toBe(true);
    expect(workSurface?.contains(screen.getByText('Agent content'))).toBe(true);
    expect(workSurface?.contains(titlebar)).toBe(true);
    expect(workSurface?.contains(right)).toBe(true);
    expect(within(right).queryByRole('heading')).toBeNull();
    expect(within(right).queryByRole('navigation')).toBeNull();
    expect(
      container.querySelectorAll('[data-work-surface-frame]'),
    ).toHaveLength(1);
  });

  it('routes shared titlebar controls through the injected shell actions', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    expect(useNavigation).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(navigation.back).toHaveBeenCalledOnce();
    expect(navigation.forward).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(
      screen.queryByRole('complementary', { name: 'Workspace navigation' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Show sidebar' }),
    ).toBeTruthy();
  });

  it('resizes the side panel through its accessible handle and persists the width', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Show side panel' }));

    const right = screen.getByRole('complementary', { name: 'Side panel' });
    const resizeHandle = within(right).getByRole('separator', {
      name: 'Resize panel',
    });
    const initialWidth = Number(resizeHandle.getAttribute('aria-valuenow'));
    resizeHandle.focus();

    await user.keyboard('{ArrowLeft}');

    const resizedWidth = Number(resizeHandle.getAttribute('aria-valuenow'));
    expect(resizedWidth).toBeGreaterThan(initialWidth);
    await waitFor(() => {
      expect(
        localStorage.getItem(
          `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceRightWidth}`,
        ),
      ).toBe(String(resizedWidth));
    });
  });

  it('collapses and restores workspace navigation', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(
      screen.queryByRole('complementary', { name: 'Workspace navigation' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));

    expect(
      screen.getByRole('complementary', { name: 'Workspace navigation' }),
    ).toBeTruthy();
  });

  it('collapses and restores the empty right panel without removing the page', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);
    const page = screen.getByRole('region', { name: 'Agent' });
    const workSurface = page.closest('[data-work-surface]');

    expect(
      screen.getByRole('button', { name: 'Show side panel' }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('heading', { level: 1, name: 'Agent' })
    ).toBeTruthy();
    expect(
      screen.queryByRole('complementary', { name: 'Side panel' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show side panel' }));

    const rightPanel = screen.getByRole('complementary', {
      name: 'Side panel',
    });
    expect(
      within(rightPanel).getByRole('separator', { name: 'Resize panel' }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Agent' })).toBe(page);
    expect(page.closest('[data-work-surface]')).toBe(workSurface);
    expect(workSurface?.contains(rightPanel)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));

    expect(
      screen.queryByRole('complementary', { name: 'Side panel' }),
    ).toBeNull();
    expect(screen.getByRole('region', { name: 'Agent' })).toBe(page);
  });

  it('resizes workspace navigation within app limits and persists its width', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const resizeHandle = within(left).getByRole('separator', {
      name: 'Resize panel',
    });
    resizeHandle.focus();

    await user.keyboard('{Home}');
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('180');

    await user.keyboard('{End}');
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('400');
    await waitFor(() => {
      expect(
        localStorage.getItem(
          `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftWidth}`,
        ),
      ).toBe('400');
    });
  });

  it('restores the resized workspace navigation width after collapse', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const resizeHandle = within(left).getByRole('separator', {
      name: 'Resize panel',
    });
    resizeHandle.focus();
    await user.keyboard('{End}');

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));

    expect(
      within(
        screen.getByRole('complementary', {
          name: 'Workspace navigation',
        }),
      )
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('400');
  });

  it('persists dashboard collapse state separately from editor panels', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Show side panel' }));
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));

    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed}`,
      ),
    ).toBe('true');
    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed}`,
      ),
    ).toBe('true');
    expect(localStorage.getItem('editor:panel:sidebar:collapsed')).toBeNull();
    expect(localStorage.getItem('editor:panel:inspector:collapsed')).toBeNull();
  });

  it('does not render editor-only zoom controls', () => {
    render(<DashboardShell />);

    expect(
      screen.queryByRole('button', { name: /zoom|view options/i }),
    ).toBeNull();
  });
});
