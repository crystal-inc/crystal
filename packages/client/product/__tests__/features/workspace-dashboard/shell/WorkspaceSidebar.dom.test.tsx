import {
  cleanup,
  fireEvent,
  screen,
  waitForElementToBeRemoved,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { Route } from '@/navigation/routes';
import { WorkspaceSidebar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';
import { createLocalProductServices } from '@/createLocalProductServices';
import { RequireWorkspaceCatalog } from '@/features/workspace-catalog';
import { renderWithProductData } from '../../../_test-utils';

const navigation = vi.hoisted(() => ({
  route: { screen: 'agent' } as Route,
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));
const toggleLeft = vi.hoisted(() => vi.fn());
const currentTeam = vi.hoisted(() => ({
  result: {
    data: { name: 'Default' } as { name: string } | undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  },
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    route: navigation.route,
    navigate: navigation.navigate,
    back: navigation.back,
    forward: navigation.forward,
  }),
}));

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useCurrentTeam: () => currentTeam.result,
}));

async function renderSidebar(route: Route) {
  navigation.route = route;
  const view = await renderWithProductData(
    <RequireWorkspaceCatalog
      pending={<p role='status'>Loading workspace catalog…</p>}
    >
      <AppShell.Provider
        state={{ leftCollapsed: false, rightCollapsed: false }}
        actions={{
          toggleLeft,
          toggleRight: vi.fn(),
          back: navigation.back,
          forward: navigation.forward,
        }}
        meta={{}}
      >
        <WorkspaceSidebar />
      </AppShell.Provider>
    </RequireWorkspaceCatalog>,
    {
      workspaceCatalogService: createLocalProductServices().workspaceCatalog,
    },
  );
  await waitForElementToBeRemoved(() =>
    screen.queryByText('Loading workspace catalog…'),
  );
  return view;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  navigation.route = { screen: 'agent' };
  currentTeam.result = {
    data: { name: 'Default' },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  };
});

describe('WorkspaceSidebar', () => {
  it('renders one flat navigation in product order', async () => {
    const user = userEvent.setup();
    await renderSidebar({ screen: 'agent' });

    expect(screen.getByText('Default', { selector: 'span' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Recent' }).getAttribute('href'),
    ).toBe('/recent');
    expect(
      screen.getByRole('link', { name: 'Agent' }).getAttribute('href'),
    ).toBe('/');
    expect(
      screen.getByRole('link', { name: 'Drafts' }).getAttribute('href'),
    ).toBe('/drafts');
    expect(
      screen.getByRole('link', { name: 'All projects' }).getAttribute('href'),
    ).toBe('/projects');
    const plugins = screen.getByRole('button', { name: 'Plugins' });

    expect(screen.getByText('Plugins').closest('a')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sources' })).toBeNull();
    expect(screen.queryByText('Sources')).toBeNull();

    const navigationLabels = screen
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(navigationLabels).toEqual([
      'Recent',
      'Agent',
      'Drafts',
      'All projects',
    ]);

    await user.click(plugins);

    expect(navigation.navigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('link', { name: 'Recent' }));
    expect(navigation.navigate).toHaveBeenCalledWith({ screen: 'recent' });
  });

  it('renders empty durable AI history without fixture chats', async () => {
    await renderSidebar({ screen: 'agent' });

    const history = screen.getByRole('navigation', {
      name: 'AI history navigation',
    });

    expect(
      within(history).getByRole('heading', { name: 'Projects' }),
    ).toBeTruthy();
    expect(within(history).getByText('No project chats yet')).toBeTruthy();
    expect(within(history).queryByRole('heading', { name: 'Chats' })).toBeNull();
    expect(within(history).queryByText('Continue canvas testing')).toBeNull();
    expect(within(history).queryByText('Landing page exploration')).toBeNull();
  });

  it('leaves modified link clicks to the host navigation', async () => {
    await renderSidebar({ screen: 'agent' });
    const recentLink = screen.getByRole('link', { name: 'Recent' });
    const preventHostNavigation = (event: MouseEvent) => {
      event.preventDefault();
    };
    recentLink.addEventListener('click', preventHostNavigation);

    fireEvent.click(recentLink, {
      metaKey: true,
    });

    expect(navigation.navigate).not.toHaveBeenCalled();
    recentLink.removeEventListener('click', preventHostNavigation);
  });

  it('derives the active item from the current route', async () => {
    await renderSidebar({ screen: 'drafts' });

    expect(
      screen.getByRole('link', { name: 'Drafts' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      screen.getByRole('link', { name: 'Agent' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('maps project detail routes to All projects navigation', async () => {
    await renderSidebar({
      screen: 'project',
      projectId: 'project-1' as ProjectId,
    });

    expect(
      screen
        .getByRole('link', { name: 'All projects' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  // The team still gates which links exist, so the query stays. What must not
  // survive is any trace of it on screen — the sidebar names workspaces, never
  // the team that scopes them.
  it('never names the team, however the query resolves', async () => {
    await renderSidebar({ screen: 'agent' });
    expect(screen.queryByText(/team/i)).toBeNull();

    cleanup();
    currentTeam.result = {
      data: undefined,
      isPending: true,
      isError: false,
      refetch: vi.fn(),
    };
    await renderSidebar({ screen: 'agent' });
    expect(screen.queryByText(/team/i)).toBeNull();

    cleanup();
    currentTeam.result = {
      data: undefined,
      isPending: false,
      isError: true,
      refetch: vi.fn(),
    };
    await renderSidebar({ screen: 'agent' });
    expect(screen.queryByText(/team/i)).toBeNull();
  });

  it('announces the pending navigation state', async () => {
    currentTeam.result = {
      data: undefined,
      isPending: true,
      isError: false,
      refetch: vi.fn(),
    };

    await renderSidebar({ screen: 'agent' });

    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });

  it.each([
    ['failed query', true],
    ['missing team', false],
  ])(
    'offers a retry when the navigation is unavailable: %s',
    async (_, isError) => {
      const user = userEvent.setup();
      const refetch = vi.fn();
      currentTeam.result = {
        data: undefined,
        isPending: false,
        isError,
        refetch,
      };

      await renderSidebar({ screen: 'agent' });

      expect(screen.getByRole('alert').textContent).toContain(
        'Couldn’t load navigation.',
      );
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(refetch).toHaveBeenCalledOnce();
    },
  );

  it('exposes the shared left-panel collapse control', async () => {
    const user = userEvent.setup();
    await renderSidebar({ screen: 'agent' });

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(toggleLeft).toHaveBeenCalledOnce();
  });

  it('uses the shared history navigation controls', async () => {
    const user = userEvent.setup();
    await renderSidebar({ screen: 'agent' });

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(navigation.back).toHaveBeenCalledOnce();
    expect(navigation.forward).toHaveBeenCalledOnce();
  });
});
