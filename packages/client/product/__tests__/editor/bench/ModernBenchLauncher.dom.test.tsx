import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createFakeWorkspaceCatalog } from '../../features/workspace-catalog/_fakeCatalog';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '@test/_helpers/renderWithRouter';
import {
  useSession,
  type SessionState,
} from '@/features/auth/core/hooks/useSession';
import type { WorkspaceCatalogService } from '@/composition';
import { ModernBenchLauncher } from '@/features/editor/bench/ModernBenchLauncher';
import { openBenchWorkspace } from '@/features/editor/bench/workspaces/openBenchWorkspace';
vi.mock('@/features/editor/bench/workspaces/openBenchWorkspace', () => ({
  openBenchWorkspace: vi.fn(),
}));
vi.mock('@/features/auth/core/hooks/useSession', () => ({
  useSession: vi.fn(),
}));
const signedIn: SessionState = {
  status: 'authenticated',
  principal: { userId: 'user1', sessionId: 's1', email: 'a@b.c', roles: [] },
  providers: [],
};
beforeEach(() => {
  vi.mocked(useSession).mockReturnValue(signedIn);
});
function renderLauncher(strict = false) {
  const { catalog } = createFakeWorkspaceCatalog();
  const createWorkspaceCatalog = vi.fn(async () => catalog);
  const service: WorkspaceCatalogService = {
    createWorkspaceCatalog,
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  const client = new QueryClient();
  const view = () => {
    const launcher = (
      <QueryClientProvider client={client}>
        <ModernBenchLauncher service={service} />
      </QueryClientProvider>
    );
    return strict ? <StrictMode>{launcher}</StrictMode> : launcher;
  };
  const rendered = renderWithRouter(view());
  return {
    ...rendered,
    createWorkspaceCatalog,
    refresh: () => rendered.rerender(view()),
  };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, '', '/');
});
it.each([
  ['Modern · 1k', 'modern-1k'],
  ['Modern · 100k', 'modern-100k'],
  ['Effects · 2k', 'effects-2k'],
])(
  'opens %s only after its ordinary workspace is prepared',
  async (name, sceneId) => {
    let complete!: (
      value: Awaited<ReturnType<typeof openBenchWorkspace>>,
    ) => void;
    vi.mocked(openBenchWorkspace).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const user = userEvent.setup();
    renderLauncher();
    await user.click(await screen.findByRole('button', { name }));
    expect(window.location.pathname).toBe('/');
    expect(
      screen
        .getByRole('button', { name: `Preparing ${name}…` })
        .getAttribute('disabled'),
    ).not.toBeNull();
    expect(openBenchWorkspace).toHaveBeenCalledWith(
      sceneId,
      expect.any(Object),
    );
    complete({ workspaceId: 'ready-file', dispose: vi.fn() });
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/ready-file'),
    );
  },
);
it('shows preparation failure and never opens an empty editor id', async () => {
  vi.mocked(openBenchWorkspace).mockRejectedValue(
    new Error('Templates unavailable'),
  );
  renderLauncher();
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Modern · 1k' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Templates unavailable',
  );
  expect(window.location.pathname).toBe('/');
});
it('releases a prepared handoff after the launcher unmounts', async () => {
  let complete!: (
    value: Awaited<ReturnType<typeof openBenchWorkspace>>,
  ) => void;
  vi.mocked(openBenchWorkspace).mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const { unmount } = renderLauncher();
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Modern · 1k' }));
  unmount();
  const dispose = vi.fn();
  complete({ workspaceId: 'stale-file', dispose });
  await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
  expect(window.location.pathname).toBe('/');
});

it('can prepare on the first click after StrictMode replays the mount lifetime', async () => {
  vi.mocked(openBenchWorkspace).mockImplementation(async (_scene, options) => {
    expect(options.signal.aborted).toBe(false);
    return { workspaceId: 'strict-ready', dispose: vi.fn() };
  });
  renderLauncher(true);
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Modern · 1k' }));
  await waitFor(() =>
    expect(window.location.pathname).toBe('/editor/strict-ready'),
  );
});

it('acquires its catalog after sign-in and replaces it on a new session', async () => {
  vi.mocked(useSession).mockReturnValue({ status: 'anonymous' });
  const { refresh, createWorkspaceCatalog } = renderLauncher();
  expect(createWorkspaceCatalog).not.toHaveBeenCalled();
  vi.mocked(useSession).mockReturnValue(signedIn);
  refresh();
  await screen.findByRole('button', { name: 'Modern · 1k' });
  expect(createWorkspaceCatalog).toHaveBeenCalledTimes(1);
  vi.mocked(useSession).mockReturnValue({
    ...signedIn,
    principal: { ...signedIn.principal, sessionId: 's2' },
  });
  refresh();
  await screen.findByRole('button', { name: 'Modern · 1k' });
  expect(createWorkspaceCatalog).toHaveBeenCalledTimes(2);
});
