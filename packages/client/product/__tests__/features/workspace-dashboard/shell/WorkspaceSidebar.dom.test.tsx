import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { Route } from '@/navigation/routes';
import { WorkspaceSidebar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';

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

vi.mock('@/features/workspace-catalog', () => ({
  useCurrentTeam: () => currentTeam.result,
}));

function renderSidebar(route: Route) {
  navigation.route = route;
  return render(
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
    </AppShell.Provider>,
  );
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
  it('renders the personal and Team navigation in product order', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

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
      screen.getByRole('link', { name: 'Projects' }).getAttribute('href'),
    ).toBe('/projects');
    const plugins = screen.getByRole('button', { name: 'Plugins' });
    const sources = screen.getByRole('button', { name: 'Sources' });

    expect(screen.getByText('Plugins').closest('a')).toBeNull();
    expect(screen.getByText('Sources').closest('a')).toBeNull();

    const navigationLabels = screen
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(navigationLabels).toEqual(['Recent', 'Agent', 'Drafts', 'Projects']);

    await user.click(plugins);
    await user.click(sources);

    expect(navigation.navigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('link', { name: 'Recent' }));
    expect(navigation.navigate).toHaveBeenCalledWith({ screen: 'recent' });
  });

  it('renders the shared AI history in workspace navigation', () => {
    renderSidebar({ screen: 'agent' });

    const history = screen.getByRole('navigation', {
      name: 'AI history navigation',
    });

    expect(
      within(history).getByRole('heading', { name: 'Projects' }),
    ).toBeTruthy();
    expect(within(history).getByRole('heading', { name: 'Chats' })).toBeTruthy();
    expect(within(history).getByText('Refactor button tokens')).toBeTruthy();
    expect(within(history).getByText('Continue canvas testing')).toBeTruthy();
  });

  it('leaves modified link clicks to the host navigation', () => {
    renderSidebar({ screen: 'agent' });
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

  it('derives the active item from the current route', () => {
    renderSidebar({ screen: 'drafts' });

    expect(
      screen.getByRole('link', { name: 'Drafts' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      screen.getByRole('link', { name: 'Agent' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('maps project detail routes to Projects navigation', () => {
    renderSidebar({ screen: 'project', projectId: 'project-1' as ProjectId });

    expect(
      screen
        .getByRole('link', { name: 'Projects' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('presents the stored team name with the Team suffix', () => {
    renderSidebar({ screen: 'agent' });

    expect(screen.getByText("Default's Team")).toBeTruthy();
    expect(screen.queryByText("Default's Team's Team")).toBeNull();
  });

  it('collapses and restores the team navigation from the team heading', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

    const teamToggle = screen.getByRole('button', {
      name: "Default's Team",
    });

    expect(teamToggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('link', { name: 'Drafts' })).toBeTruthy();

    await user.click(teamToggle);

    expect(teamToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Drafts' })).toBeNull();
    expect(
      screen.getByRole('navigation', { name: 'AI history navigation' }),
    ).toBeTruthy();

    await user.click(teamToggle);

    expect(screen.getByRole('link', { name: 'Drafts' })).toBeTruthy();
  });

  it('announces the pending team state', () => {
    currentTeam.result = {
      data: undefined,
      isPending: true,
      isError: false,
      refetch: vi.fn(),
    };

    renderSidebar({ screen: 'agent' });

    expect(screen.getByRole('status').textContent).toBe('Loading team…');
    expect(screen.queryByText('Team')).toBeNull();
  });

  it.each([
    ['failed query', true],
    ['missing team', false],
  ])('offers a retry when the team is unavailable: %s', async (_, isError) => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    currentTeam.result = {
      data: undefined,
      isPending: false,
      isError,
      refetch,
    };

    renderSidebar({ screen: 'agent' });

    expect(screen.getByRole('alert').textContent).toContain(
      'Couldn’t load team.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('exposes the shared left-panel collapse control', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(toggleLeft).toHaveBeenCalledOnce();
  });

  it('uses the shared history navigation controls', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(navigation.back).toHaveBeenCalledOnce();
    expect(navigation.forward).toHaveBeenCalledOnce();
  });
});
