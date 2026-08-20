import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { DashboardRoute } from '@/navigation/routes';
import { WorkspaceTopBar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';

const currentTeam = vi.hoisted(() => ({
  data: { id: 'team-1' },
  isPending: false,
  isError: false,
}));
const projects = vi.hoisted(() => ({
  data: [
    {
      id: 'project-1',
      teamId: 'team-1',
      name: 'Website redesign',
      trashedAt: null,
    },
  ],
  isPending: false,
  isError: false,
}));

vi.mock('@/features/workspace-catalog', () => ({
  useCurrentTeam: () => currentTeam,
  useProjects: () => projects,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderTopBar(route: DashboardRoute) {
  return render(
    <AppShell.Provider
      state={{ leftCollapsed: false, rightCollapsed: false }}
      actions={{
        toggleLeft: vi.fn(),
        toggleRight: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
      }}
      meta={{}}
    >
      <WorkspaceTopBar route={route} />
    </AppShell.Provider>,
  );
}

describe('WorkspaceTopBar', () => {
  it.each([
    [{ screen: 'agent' }, 'Agent'],
    [{ screen: 'recent' }, 'Recent'],
    [{ screen: 'drafts' }, 'Drafts'],
    [{ screen: 'projects' }, 'All projects'],
  ] as const)('owns the %s route title', (route, title) => {
    renderTopBar(route);

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('uses the real project name for a project detail route', () => {
    renderTopBar({ screen: 'project', projectId: 'project-1' as ProjectId });

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Website redesign',
      }),
    ).toBeTruthy();
  });

  it('keeps navigation controls outside the route-title bar', () => {
    const { container } = renderTopBar({ screen: 'recent' });
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });

    expect(titlebar.contains(screen.getByRole('heading'))).toBe(true);
    expect(container.querySelector('[data-tauri-drag-region]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
  });
});
