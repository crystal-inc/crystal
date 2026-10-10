import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import type { DashboardRoute } from '@/navigation/routes';
import { WorkspaceTopBar } from '@/features/workspace-dashboard';
import { APP_CORNER_RADIUS, AppShell } from '@/shared/app-shell';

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

function renderTopBar(route: DashboardRoute) {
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
          <WorkspaceTopBar route={route} />
        </AppShell.Provider>
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
}

describe('WorkspaceTopBar', () => {
  it('carries actions and identity, no title and no history', () => {
    const { container } = renderTopBar({ screen: 'dashboard' });
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });

    // The bar carries the brand at left — a mark, not a page heading; each
    // page still names itself in its own content.
    expect(screen.queryByRole('heading')).toBeNull();
    expect(titlebar.textContent).toContain('Crystal');
    expect(
      titlebar.contains(screen.getByRole('button', { name: 'New file' })),
    ).toBe(true);
    // Identity lives in the sidebar's account row now, not in the bar.
    expect(screen.queryByRole('img', { name: 'Your profile' })).toBeNull();
    // The editor's bar carries no history arrows and neither does this one.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    // No left panel on the dashboard, so nothing offers to collapse one.
    expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull();
    expect(container.querySelector('[data-tauri-drag-region]')).not.toBeNull();
  });

  it('draws the titlebar action black, at the shared corner, past Button own', () => {
    renderTopBar({ screen: 'dashboard' });

    const action = screen.getByRole('button', { name: 'New file' });

    // The ui-kit's filled call to action is deliberately near-black.
    expect(action.classList.contains('bg-foreground')).toBe(true);
    // The corner has to be a STYLE: `Button` hardcodes `rounded-md`, and
    // ui-kit's `cn` is plain clsx with no tailwind-merge, so a competing class
    // would leave BOTH in the attribute and let stylesheet order decide.
    expect(action.style.borderRadius).toBe(`${APP_CORNER_RADIUS}px`);
    expect(action.classList.contains('rounded-[12px]')).toBe(false);
  });

  it('opens an explicit project choice for the current location on Recents', async () => {
    const user = userEvent.setup();
    renderTopBar({ screen: 'dashboard' });
    await user.click(screen.getByRole('button', { name: 'New file' }));
    expect(
      await screen.findByRole('dialog', { name: 'New file' }),
    ).toBeTruthy();
    expect(createMutation.mutate).not.toHaveBeenCalled();
  });

  it('keeps project file creation in the project page instead of duplicating it in the global titlebar', () => {
    renderTopBar({ screen: 'project', projectId: 'project-2' as ProjectId });
    expect(screen.queryByRole('button', { name: 'New file' })).toBeNull();
    expect(useCreateWorkspaceMutation).not.toHaveBeenCalled();
  });
});
