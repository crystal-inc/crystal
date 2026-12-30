import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../../onboarding/_existingAccountRpc';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import type {
  ProjectId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
} from '@repo/workspace';
import type { WorkspacePreviewService } from '@/composition';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { useHomePreparation } from '@/features/workspace-dashboard';
import type { WorkspaceCatalogContextValue } from '@/features/workspace-catalog';
import type { WorkspacePreviewRuntime } from '@/features/workspace-preview';
import { workspacePreviewRendererVersion } from '@/features/workspace-preview/config';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../../auth/_testProductRuntime';

const { local, idle } = vi.hoisted(() => ({
  local: new WeakSet<object>(),
  idle: { phase: 'ready', pendingBytes: 0, error: null },
}));
const origin = {
  kind: 'local',
  accountId: 'account',
  libraryId: 'library',
} as const;

vi.mock('@repo/workspace', async (importOriginal) => {
  const workspace = await importOriginal<typeof import('@repo/workspace')>();
  return {
    ...workspace,
    getLocalWorkspaceCatalogBinding: (catalog: object) =>
      local.has(catalog)
        ? {
            origin: {
              kind: 'local',
              accountId: 'account',
              libraryId: 'library',
            },
            subscribe: () => () => undefined,
            getSnapshot: () => idle,
          }
        : workspace.getLocalWorkspaceCatalogBinding(catalog as never),
  };
});
vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: () => null,
}));

const file = (id: string, name: string): WorkspaceSummary => ({
  id: id as WorkspaceId,
  name,
  location: { kind: 'draft', userId: fakeUserId },
  sortKey: id,
  thumbnail: null,
  createdBy: fakeUserId,
  updatedBy: fakeUserId,
  createdAt: 1,
  updatedAt: 2,
  trashedAt: null,
  lastOpenedAt: 10,
});

function libraryWith(files: readonly WorkspaceSummary[]) {
  const { catalog, team, identity } = createFakeWorkspaceCatalog();
  catalog.listTeams = vi.fn(async () => [
    { ...team, authority: 'local' } as never,
  ]);
  catalog.listProjects = vi.fn(async () => [
    {
      id: fakeProjectId as ProjectId,
      teamId: fakeTeamId,
      name: 'Launch',
      sortKey: '1',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 2,
      trashedAt: null,
    },
  ]);
  catalog.listWorkspaces = vi.fn(async (query: WorkspaceQuery) =>
    query.kind === 'drafts' || (query.kind === 'recent' && !query.teamId)
      ? files
      : [],
  );
  return { catalog, identity };
}

/** Gives every file a finished picture, as a library that has been used has. */
function withPictures(catalog: WorkspaceCatalog) {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:picture';
      static revokeObjectURL = () => undefined;
    },
  );
  catalog.previews.getManifest = vi.fn(async (workspaceId) => ({
    workspaceId,
    preset: 'workspace-card-v1' as const,
    rendererVersion: workspacePreviewRendererVersion(
      useAppThemeStore.getState().theme,
    ),
    width: 960,
    height: 600,
    targetRevision: '1',
    renderedRevision: '1',
    firstPageId: null,
    reference: `local-workspace-preview:${workspaceId}` as never,
    status: 'fresh' as const,
    generatedAt: 1,
    lastFailureAt: null,
    lease: null,
  }));
  catalog.previews.readAsset = vi.fn(async () => ({
    bytes: new Uint8Array([1]),
    mimeType: 'image/jpeg' as const,
    width: 960,
    height: 600,
  })) as never;
}

/** Lists of files answer only when the returned function is called, as storage that is slow. */
function withHeldLists(catalog: WorkspaceCatalog) {
  const list = catalog.listWorkspaces.bind(catalog);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  catalog.listWorkspaces = vi.fn((query: WorkspaceQuery) =>
    held.then(() => list(query)),
  );
  return () => answer();
}

/** The first read of one file's picture never answers, as storage that is stuck. */
function withStuckRead(catalog: WorkspaceCatalog, stuck: string) {
  const { previews } = catalog;
  const read = previews.getManifest.bind(previews);
  let reads = 0;
  previews.getManifest = vi.fn((workspaceId, at) =>
    workspaceId === stuck && reads++ === 0
      ? new Promise<never>(() => {})
      : read(workspaceId, at),
  );
}

function withStuckDecoding() {
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: () => new Promise<never>(() => {}),
  });
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  });
}

/** The dashboard's text each time the page changes, from the first change that shows it. */
function watchHome() {
  const seen: string[] = [];
  const pictures: number[] = [];
  const loading = new Set<Element>();
  const observer = new MutationObserver(() => {
    const label = screen.queryByText('Loading workspace catalog…');
    if (label) loading.add(label);
    if (screen.queryByRole('navigation', { name: 'Dashboard navigation' })) {
      seen.push(document.body.textContent ?? '');
      pictures.push(
        document.querySelectorAll('img[src="blob:picture"]').length,
      );
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return { seen, pictures, loading, stop: () => observer.disconnect() };
}

function renderHome(
  catalog: WorkspaceCatalog,
  previews: Partial<WorkspacePreviewService> = {},
) {
  const services = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: () => null },
        services: {
          auth: signedInProductAuth(),
          agent: services.agent,
          workspaceCatalog: {
            ...services.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: { ...services.workspacePreview, ...previews },
        },
      })}
    />,
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('The first Home of a library on this device', () => {
  it('is whole the first time it is on screen', async () => {
    const { catalog } = libraryWith([file('a', 'Poster'), file('b', 'Menu')]);
    withPictures(catalog);
    local.add(catalog);
    const home = watchHome();
    renderHome(catalog);
    await screen.findByText('Poster');
    home.stop();
    expect(home.seen[0]).toContain('Poster');
    expect(home.seen[0]).toContain('Launch');
    expect(home.pictures[0]).toBe(2);
    // One loading screen for both waits: its bar does not start over.
    expect(home.loading.size).toBe(1);
    expect(home.seen.join()).not.toContain('Loading Recents files');
  });

  it('opens with a list that could not be read, which offers to try again', async () => {
    const { catalog } = libraryWith([]);
    catalog.listWorkspaces = vi.fn(async () => {
      throw new Error('disk');
    });
    local.add(catalog);
    renderHome(catalog);
    await screen.findByRole('navigation', { name: 'Dashboard navigation' });
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: /try again|retry/i }),
      ).not.toHaveLength(0),
    );
  });

  it('opens without a list that is slow, whose names come as soon as it answers', async () => {
    const { catalog } = libraryWith([file('a', 'Poster')]);
    const answer = withHeldLists(catalog);
    local.add(catalog);
    renderHome(catalog);
    await screen.findByRole('navigation', { name: 'Dashboard navigation' });
    expect(screen.queryByText('Poster')).toBeNull();
    // Home joins the reads that are running instead of asking for the same lists again.
    const asked = vi
      .mocked(catalog.listWorkspaces)
      .mock.calls.map(([query]) => JSON.stringify(query));
    expect(new Set(asked).size).toBe(asked.length);
    answer();
    await screen.findByText('Poster');
  });

  it('opens without the pictures it could not read', async () => {
    const { catalog } = libraryWith([file('a', 'Poster')]);
    catalog.previews.getManifest = vi.fn(async () => {
      throw new Error('disk');
    });
    local.add(catalog);
    renderHome(catalog);
    await screen.findByText('Poster');
  });

  it('opens without a picture that never answers, which its card then reads', async () => {
    const { catalog } = libraryWith([file('a', 'Poster'), file('b', 'Menu')]);
    withPictures(catalog);
    withStuckRead(catalog, 'b');
    local.add(catalog);
    const home = watchHome();
    renderHome(catalog);
    await screen.findByText('Menu', {}, { timeout: 5000 });
    await waitFor(() => expect(home.pictures.at(-1)).toBe(2));
    home.stop();
    expect(home.seen[0]).toContain('Poster');
    expect(home.pictures[0]).toBe(1);
  });

  it('opens with a picture that never finishes decoding', async () => {
    const { catalog } = libraryWith([file('a', 'Poster'), file('b', 'Menu')]);
    withPictures(catalog);
    withStuckDecoding();
    local.add(catalog);
    const home = watchHome();
    renderHome(catalog);
    await screen.findByText('Menu', {}, { timeout: 5000 });
    home.stop();
    expect(home.pictures[0]).toBe(2);
  });

  it('opens when card pictures are not available at all', async () => {
    const { catalog } = libraryWith([file('a', 'Poster')]);
    local.add(catalog);
    renderHome(catalog, {
      createRenderer: () => {
        throw new Error('no renderer');
      },
    });
    await screen.findByText('Poster');
  });

  it('is not held back by a catalog that answers over the network', async () => {
    const { catalog } = libraryWith([]);
    catalog.listTeams = vi.fn(() => new Promise<never>(() => {}));
    renderHome(catalog);
    await screen.findByRole('navigation', { name: 'Dashboard navigation' });
  });
});

describe('useHomePreparation', () => {
  function preparation() {
    const { catalog, identity } = libraryWith([file('a', 'Poster')]);
    const client = new QueryClient();
    const options = {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    } as const;
    const context: WorkspaceCatalogContextValue = {
      catalog,
      identity,
      origin,
      scopeKey: 'library',
      queryOptions: options,
      mutationOptions: options,
    };
    const { result } = renderHook(useHomePreparation, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    return { catalog, context, home: result.current };
  }

  it('reads nothing for a screen that is not Home', async () => {
    const { catalog, context, home } = preparation();
    await home.lists(context, {
      screen: 'editor',
      workspaceId: 'a' as WorkspaceId,
    });
    expect(catalog.listTeams).not.toHaveBeenCalled();
    await home.lists(context, { screen: 'dashboard' });
    expect(catalog.listWorkspaces).toHaveBeenCalled();
  });

  it('never waits for pictures that come over the network', async () => {
    const { catalog, context, home } = preparation();
    await home.lists(context, { screen: 'dashboard' });
    const getManifest = vi.fn(() => new Promise<never>(() => {}));
    const runtime = {
      repository: { ...catalog.previews, getManifest },
      queryOptions: context.queryOptions,
    } as unknown as WorkspacePreviewRuntime;
    await home.pictures(runtime, { ...context, origin: undefined });
    expect(getManifest).not.toHaveBeenCalled();
  });
});
