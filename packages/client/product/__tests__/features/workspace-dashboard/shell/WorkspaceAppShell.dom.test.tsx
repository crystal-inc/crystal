import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceAppShell } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';
import { RouterProvider } from '@/navigation/RouterProvider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const navigation = vi.hoisted(() => ({
  route: { screen: 'dashboard' } as const,
  navigate: vi.fn(),
  captureNavigation: () =>
    Object.assign(navigation.navigate, { isCurrent: () => true }),
  back: vi.fn(),
  forward: vi.fn(),
}));
const useNavigation = vi.hoisted(() => vi.fn(() => navigation));

vi.mock('@/navigation/RouterProvider', () => ({
  RouterProvider: ({ children }: { children: React.ReactNode }) => children,
  useNavigation,
}));

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useWorkspaceCatalog: () => ({
    identity: { userId: 'user-1' },
    catalog: { listTeams: async () => [] },
    queryOptions: { retry: false },
    mutationOptions: { retry: false },
  }),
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

  const auth = signedInProductAuth();
  // The sidebar's account menu reads the session, as it does inside the product's boundary.
  return (
    <RouterProvider>
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceCatalogContext value={{ status: 'ready', value }}>
          <AuthServicesProvider session={auth.session} api={auth.api}>
            <WorkspaceAppShell
              route={{ screen: 'dashboard' }}
              titlebar={
                <AppShell.TopBar aria-label='Workspace titlebar'>
                  <h1>Dashboard</h1>
                </AppShell.TopBar>
              }
            >
              <section
                aria-label='Dashboard'
                className='flex h-full min-h-0 w-full flex-col'
              >
                <div className='min-h-0 flex-1 overflow-y-auto'>
                  Dashboard content
                </div>
              </section>
            </WorkspaceAppShell>
          </AuthServicesProvider>
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    </RouterProvider>
  );
}

describe('WorkspaceAppShell', () => {
  it('composes the page inside one work surface, under the titlebar', () => {
    const { container } = render(<DashboardShell />);

    const main = screen.getByRole('main');
    const workSurfaces = main.querySelectorAll<HTMLElement>(
      '[data-work-surface]',
    );
    const workSurface = workSurfaces[0];
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });

    expect(
      screen.getByRole('region', { name: 'Workspace dashboard' }),
    ).toBeTruthy();
    // One screen: the shell composes no collapsible panels at all — the
    // sidebar is permanent chrome and nothing docks on the right, so no
    // toggle and no complementary landmark exist to point at nothing.
    expect(
      screen.queryByRole('complementary', { name: 'Workspace navigation' }),
    ).toBeNull();
    expect(
      screen.queryByRole('complementary', { name: 'Side panel' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /side panel/i })).toBeNull();
    expect(workSurfaces).toHaveLength(1);
    expect(
      titlebar.contains(
        screen.getByRole('heading', { level: 1, name: 'Dashboard' }),
      ),
    ).toBe(true);
    expect(workSurface?.contains(screen.getByText('Dashboard content'))).toBe(
      true,
    );
    // The editor's arrangement: the bar OWNS the top of the window and the
    // work surface is a separate sheet below it — the titlebar precedes the
    // surface rather than living inside it.
    expect(workSurface?.contains(titlebar)).toBe(false);
    expect(main.contains(titlebar)).toBe(true);
    expect(
      titlebar.compareDocumentPosition(workSurface!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      container.querySelectorAll('[data-work-surface-frame]'),
    ).toHaveLength(1);
  });

  it('publishes host navigation and offers no legacy sidebar toggle', () => {
    render(<DashboardShell />);

    // The shell and its sidebar each read the host's navigation; nothing
    // renders history arrows or a left-panel collapse control.
    expect(useNavigation).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull();
  });

  it('does not render editor-only zoom controls', () => {
    render(<DashboardShell />);

    expect(
      screen.queryByRole('button', { name: /zoom|view options/i }),
    ).toBeNull();
  });
});
