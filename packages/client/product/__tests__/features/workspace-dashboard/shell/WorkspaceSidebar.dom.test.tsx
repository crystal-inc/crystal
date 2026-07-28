import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Route } from '@/navigation/routes';
import { WorkspaceSidebar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';

const navigation = vi.hoisted(() => ({
  route: { screen: 'agent' } as Route,
  navigate: vi.fn(),
}));
const toggleLeft = vi.hoisted(() => vi.fn());

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    route: navigation.route,
    navigate: navigation.navigate,
    back: vi.fn(),
    forward: vi.fn(),
  }),
}));

vi.mock('@/features/workspace-catalog', () => ({
  useCurrentTeam: () => ({
    data: { name: 'Default' },
    isPending: false,
    isError: false,
  }),
}));

function renderSidebar(route: Route) {
  navigation.route = route;
  return render(
    <AppShell.Provider
      state={{ leftCollapsed: false, rightCollapsed: false }}
      actions={{ toggleLeft, toggleRight: vi.fn() }}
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
});

describe('WorkspaceSidebar', () => {
  it('renders real dashboard links and navigates with typed routes', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

    expect(
      screen.getByRole('link', { name: 'Agent' }).getAttribute('href'),
    ).toBe('/');
    expect(
      screen.getByRole('link', { name: 'Recent' }).getAttribute('href'),
    ).toBe('/recent');
    expect(
      screen.getByRole('link', { name: 'Drafts' }).getAttribute('href'),
    ).toBe('/drafts');
    expect(
      screen.getByRole('link', { name: 'Projects' }).getAttribute('href'),
    ).toBe('/projects');

    await user.click(screen.getByRole('link', { name: 'Recent' }));

    expect(navigation.navigate).toHaveBeenCalledWith({ screen: 'recent' });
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
    renderSidebar({ screen: 'project', projectId: 'project-1' });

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

  it('exposes the shared left-panel collapse control', async () => {
    const user = userEvent.setup();
    renderSidebar({ screen: 'agent' });

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(toggleLeft).toHaveBeenCalledOnce();
  });
});
