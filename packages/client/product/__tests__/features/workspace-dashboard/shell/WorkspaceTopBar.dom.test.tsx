import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { DashboardRoute } from '@/navigation/routes';
import { WorkspaceTopBar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';

const navigation = vi.hoisted(() => ({
  route: { screen: 'dashboard' } as const,
  navigate: vi.fn(),
  captureNavigation: () =>
    Object.assign(navigation.navigate, { isCurrent: () => true }),
  back: vi.fn(),
  forward: vi.fn(),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  RouterProvider: ({ children }: { children: React.ReactNode }) => children,
  useNavigation: () => navigation,
}));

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
const createMutation = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(
    (
      _input: undefined,
      options?: { onSuccess?: (workspace: { id: string }) => void },
    ) => options?.onSuccess?.({ id: 'workspace-new' }),
  ),
}));
const useCreateWorkspaceMutation = vi.hoisted(() =>
  vi.fn(() => createMutation),
);

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useWorkspaceCatalog: () => ({ identity: { userId: 'user-1' } }),
  useCurrentTeam: () => currentTeam,
  useProjects: () => projects,
  useCreateWorkspaceMutation,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const shellActions = {
  toggleLeft: vi.fn(),
  toggleRight: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
};

function renderTopBar(route: DashboardRoute, actions?: ReactNode) {
  const fake = createFakeWorkspaceCatalog();
  const value: WorkspaceCatalogContextValue = {
    catalog: fake.catalog,
    identity: fake.identity,
    queryOptions: {
      retry: false,
      staleTime: Infinity,
      networkMode: 'always',
      refetchOnWindowFocus: false,
    },
    mutationOptions: { retry: false, networkMode: 'always' },
  };

  return render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceCatalogContext value={{ status: 'ready', value }}>
        <AppShell.Provider
          state={{ leftCollapsed: false, rightCollapsed: false }}
          actions={shellActions}
          meta={{}}
        >
          <WorkspaceTopBar route={route} actions={actions} />
        </AppShell.Provider>
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
}

describe('WorkspaceTopBar', () => {
  it('carries the actions, with no brand, title or history', () => {
    renderTopBar({ screen: 'dashboard' });
    const bar = screen.getByRole('toolbar', { name: 'Workspace actions' });

    // The window has no title row any more: no brand, no page heading.
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(bar.textContent).not.toContain('Crystal');
    expect(bar.contains(screen.getByRole('button', { name: 'New file' }))).toBe(
      true,
    );
    // Identity lives in the sidebar's account row, not in the bar.
    expect(screen.queryByRole('img', { name: 'Your profile' })).toBeNull();
    // The dashboard is home: no way back, and no history arrows.
    expect(
      screen.queryByRole('button', { name: 'Go to dashboard' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull();
  });

  it('places the route actions in the bar, after the way back', () => {
    renderTopBar(
      { screen: 'project', projectId: 'project-2' as ProjectId },
      <button type='button'>Route action</button>,
    );
    const bar = screen.getByRole('toolbar', { name: 'Workspace actions' });
    const back = within(bar).getByRole('button', { name: 'Go to dashboard' });
    const action = within(bar).getByRole('button', { name: 'Route action' });
    expect(
      back.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('draws the titlebar action black, at the shared corner, past Button own', () => {
    renderTopBar({ screen: 'dashboard' });

    const action = screen.getByRole('button', { name: 'New file' });

    // The ui-kit's filled call to action is deliberately near-black.
    expect(action.classList.contains('bg-foreground')).toBe(true);
    // The action applies the shared corner radius through its inline style.
    expect(action.style.borderRadius).toBe('8px');
    expect(action.classList.contains('rounded-[12px]')).toBe(false);
  });

  it('creates a draft straight from Home, without asking where', async () => {
    const user = userEvent.setup();
    renderTopBar({ screen: 'dashboard' });
    await user.click(screen.getByRole('button', { name: 'New file' }));
    expect(screen.queryByRole('dialog', { name: 'New file' })).toBeNull();
    expect(useCreateWorkspaceMutation).toHaveBeenCalledWith({
      kind: 'draft',
      userId: 'user-1',
    });
    expect(createMutation.mutate).toHaveBeenCalledOnce();
  });

  it('names the project and creates its files from the bar, as every page does', async () => {
    const user = userEvent.setup();
    renderTopBar({ screen: 'project', projectId: 'project-1' as ProjectId });
    expect(
      screen.getByRole('heading', { name: 'Website redesign' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'New file' }));
    expect(useCreateWorkspaceMutation).toHaveBeenCalledWith(
      { kind: 'project', teamId: 'team-1', projectId: 'project-1' },
      undefined,
    );
    expect(createMutation.mutate).toHaveBeenCalledOnce();
  });

  it('keeps New file out of the bar of a project this team does not hold', () => {
    renderTopBar({ screen: 'project', projectId: 'project-2' as ProjectId });
    expect(screen.queryByRole('button', { name: 'New file' })).toBeNull();
  });
});
