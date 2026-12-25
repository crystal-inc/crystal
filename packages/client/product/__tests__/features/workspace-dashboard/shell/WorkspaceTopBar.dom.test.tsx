import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { DashboardRoute } from '@/navigation/routes';
import { WorkspaceTopBar } from '@/features/workspace-dashboard';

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
        <WorkspaceTopBar route={route} actions={actions} />
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
}

describe('WorkspaceTopBar', () => {
  it('keeps custom actions and hides New file when the team does not hold the project', () => {
    renderTopBar(
      { screen: 'project', projectId: 'project-2' as ProjectId },
      <button type='button'>Route action</button>,
    );
    const bar = screen.getByRole('toolbar', { name: 'Workspace actions' });
    expect(
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Route action']);
    expect(screen.queryByRole('button', { name: 'New file' })).toBeNull();
  });
});
