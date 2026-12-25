import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../onboarding/_existingAccountRpc';
import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@repo/workspace';

const { productAppQueryClients } = vi.hoisted(() => ({
  productAppQueryClients: [] as QueryClient[],
}));

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: () => null,
}));
vi.mock('@/features/editor/devtools/installEditorDevtools', () => ({
  installEditorDevtools: vi.fn(),
  setEditorTraceEnabled: vi.fn(),
  subscribeEditorTrace: vi.fn(() => vi.fn()),
}));
vi.mock('@/features/editor/devtools/tabs/performance/metricsStream', () => ({
  maybeStartMetricsStream: vi.fn(),
}));
vi.mock('@/shared/api/queryClient', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return {
    createQueryClient: () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      productAppQueryClients.push(queryClient);
      return queryClient;
    },
  };
});

import { ProductApp } from '@/ProductApp';
import type { WorkspaceCatalogService } from '@/composition';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  RequireWorkspaceCatalog,
  WorkspaceCatalogProvider,
  useOptionalWorkspaceCatalog,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { signedInProductAuth } from '../auth/_testProductRuntime';

const userId = 'user-1' as UserId;
const teamId = 'team-1' as TeamId;
const identity: LocalIdentity = { userId };
const team: Team = {
  id: teamId,
  name: 'Default',
  createdBy: userId,
  createdAt: 1,
  updatedAt: 1,
};
const queryClients = new Set<QueryClient>();

function createFakeCatalog() {
  let listener: (() => void) | undefined;
  const unsubscribe = vi.fn();
  const catalog: WorkspaceCatalog = {
    previews: {
      // Only subscribe is exercised here; the rest reject so an unstubbed
      // call fails loudly instead of silently returning a bogus preview.
      getManifest: async () => null,
      getManifests: async (workspaceIds) => workspaceIds.map(() => null),
      readAsset: async () => null,
      markStale: () =>
        Promise.reject(new Error('previews.markStale is not stubbed')),
      beginGeneration: async () => null,
      commitGeneration: async () => null,
      failGeneration: async () => null,
      subscribe: vi.fn(() => () => undefined),
    },
    pagePreviews: {
      list: async () => [],
      readAsset: async () => null,
      subscribe: () => () => undefined,
    },
    listTeams: vi.fn(async () => [
      {
        ...team,
        description: null,
        avatar: null,
        authority: 'local' as const,
        role: null,
        contentAccess: null,
        capabilities: null,
      },
    ]),
    setCurrentTeam: vi.fn(async () => undefined),
    getWorkspace: vi.fn(async () => null),
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => []),
    listWorkspaces: vi.fn(async (): Promise<readonly WorkspaceSummary[]> => []),
    createProject: vi.fn(),
    createWorkspace: vi.fn(async (input): Promise<Workspace> => ({
      ...input,
      sortKey: 'a',
      thumbnail: null,
      createdBy: input.actorId,
      updatedBy: input.actorId,
      createdAt: input.at,
      updatedAt: input.at,
      trashedAt: null,
    })),
    renameWorkspace: vi.fn(),
    moveWorkspace: vi.fn(),
    trashWorkspace: vi.fn(),
    recordVisit: vi.fn(),
    subscribe: vi.fn((nextListener) => {
      listener = nextListener;
      return unsubscribe;
    }),
    destroy: vi.fn(async () => undefined),
  };

  return {
    catalog,
    emit: () => listener?.(),
    unsubscribe,
  };
}

/** Subscriptions taken minus subscriptions released: the count that must be
 *  1 while a catalog is published and 0 once it is gone. */
function liveSubscriptions(fake: ReturnType<typeof createFakeCatalog>): number {
  return (
    vi.mocked(fake.catalog.subscribe).mock.calls.length -
    fake.unsubscribe.mock.calls.length
  );
}

function createService(
  createWorkspaceCatalog: () => Promise<WorkspaceCatalog>,
): WorkspaceCatalogService {
  const localService = createTestProductServices().workspaceCatalog;
  return {
    ...localService,
    createWorkspaceCatalog,
  };
}

function renderProvider(
  service: WorkspaceCatalogService,
  children: ReactNode,
  strict = false,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClients.add(queryClient);
  const tree = (
    <QueryClientProvider client={queryClient}>
      <WorkspaceCatalogProvider service={service}>
        {/* The gate carries no copy of its own: a screen passes what it wants
            shown while it waits and when it never resolves, exactly as
            `ProductApp` does for the dashboard. */}
        <RequireWorkspaceCatalog
          pending={<p role='status'>Loading workspace catalog…</p>}
          failed={(error) => <p role='alert'>{error.message}</p>}
        >
          {children}
        </RequireWorkspaceCatalog>
      </WorkspaceCatalogProvider>
    </QueryClientProvider>
  );

  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

function renderProviderUngated(
  service: WorkspaceCatalogService,
  children: ReactNode,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClients.add(queryClient);

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceCatalogProvider service={service}>
        {children}
      </WorkspaceCatalogProvider>
    </QueryClientProvider>,
  );
}

function CatalogReady() {
  useWorkspaceCatalog();
  return <p role='status'>Catalog ready</p>;
}

/** Renders regardless of the catalog, so it can witness what the provider lets
 *  through before one is ready. */
function CatalogProbe() {
  const catalog = useOptionalWorkspaceCatalog();
  return <p>{catalog ? 'Catalog present' : 'Catalog absent'}</p>;
}

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients) queryClient.clear();
  queryClients.clear();
  for (const queryClient of productAppQueryClients) queryClient.clear();
  productAppQueryClients.length = 0;
});

describe('WorkspaceCatalogProvider', () => {
  it('injects the composition catalog into ProductApp hooks', async () => {
    const fake = createFakeCatalog();
    const createWorkspaceCatalog = vi.fn(async () => fake.catalog);

    render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            auth: signedInProductAuth(),
            agent: createTestProductServices().agent,
            workspaceCatalog: createService(createWorkspaceCatalog),
            workspacePreview: createTestProductServices().workspacePreview,
          },
        })}
      />,
    );

    // The dashboard names no team, so the proof that the team query resolved
    // is the create affordance it gates: it mounts only once `useCurrentTeam`
    // settles against the injected catalog.
    expect(
      await within(
        await screen.findByRole('navigation', { name: 'Dashboard navigation' }),
      ).findByRole('button', { name: 'New project' }),
    ).not.toBeNull();
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledWith({
      kind: 'recent',
      teamId,
      userId,
    });
    expect(createWorkspaceCatalog).toHaveBeenCalledOnce();
    expect(fake.catalog.getLocalIdentity).toHaveBeenCalledOnce();
    expect(fake.catalog.getCurrentTeam).toHaveBeenCalledOnce();
  });

  it('subscribes once and performs exact cleanup for its created instance', async () => {
    const fake = createFakeCatalog();
    const view = renderProvider(
      createService(async () => fake.catalog),
      <CatalogReady />,
    );

    expect(await screen.findByText('Catalog ready')).not.toBeNull();
    await waitFor(() => expect(fake.catalog.subscribe).toHaveBeenCalledOnce());

    view.unmount();

    await waitFor(() => expect(fake.unsubscribe).toHaveBeenCalledOnce());
    expect(fake.catalog.destroy).toHaveBeenCalledOnce();
  });

  it('destroys an instance that resolves after its owner unmounts', async () => {
    const fake = createFakeCatalog();
    let resolveCatalog!: (catalog: WorkspaceCatalog) => void;
    const pendingCatalog = new Promise<WorkspaceCatalog>((resolve) => {
      resolveCatalog = resolve;
    });
    const view = renderProvider(
      createService(() => pendingCatalog),
      <CatalogReady />,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'Loading workspace catalog',
    );
    view.unmount();
    resolveCatalog(fake.catalog);

    await waitFor(() => expect(fake.catalog.destroy).toHaveBeenCalledOnce());
    expect(fake.catalog.subscribe).not.toHaveBeenCalled();
  });

  it('shows the factory failure only in the gated subtree', async () => {
    const factory = vi.fn(async () => {
      throw new Error('IndexedDB unavailable');
    });
    renderProviderUngated(
      createService(factory),
      <>
        <CatalogProbe />
        <RequireWorkspaceCatalog
          failed={(error) => <p role='alert'>{error.message}</p>}
        >
          <CatalogReady />
        </RequireWorkspaceCatalog>
      </>,
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      'IndexedDB unavailable',
    );
    expect(screen.getByText('Catalog absent')).toBeTruthy();
    expect(screen.queryByText('Catalog ready')).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('keeps StrictMode loser and winner lifecycles isolated', async () => {
    const first = createFakeCatalog();
    const second = createFakeCatalog();
    const catalogs = [first.catalog, second.catalog];
    const createWorkspaceCatalog = vi.fn(async () => {
      const catalog = catalogs.shift();
      if (!catalog) throw new Error('Unexpected extra factory call');
      return catalog;
    });
    const view = renderProvider(
      createService(createWorkspaceCatalog),
      <CatalogReady />,
      true,
    );

    expect(await screen.findByText('Catalog ready')).not.toBeNull();
    await waitFor(() => {
      expect(createWorkspaceCatalog).toHaveBeenCalledTimes(2);
      // The discarded setup destroys its own instance and never subscribes to
      // it; the published one stays alive with exactly one live subscription.
      expect(first.catalog.destroy).toHaveBeenCalledOnce();
      expect(first.catalog.subscribe).not.toHaveBeenCalled();
      expect(second.catalog.destroy).not.toHaveBeenCalled();
      expect(liveSubscriptions(second)).toBe(1);
    });

    view.unmount();

    await waitFor(() => expect(second.catalog.destroy).toHaveBeenCalledOnce());
    expect(liveSubscriptions(second)).toBe(0);
    expect(liveSubscriptions(first)).toBe(0);
  });

  // The provider is mounted above the router, so withholding children would put
  // catalog storage in front of routes that do not need it: an editor whose own
  // database is healthy included.
  it('renders its children while the catalog is still opening', async () => {
    const fake = createFakeCatalog();
    let resolveCatalog!: (catalog: WorkspaceCatalog) => void;
    const pendingCatalog = new Promise<WorkspaceCatalog>((resolve) => {
      resolveCatalog = resolve;
    });
    renderProviderUngated(
      createService(() => pendingCatalog),
      <CatalogProbe />,
    );

    expect(screen.getByText('Catalog absent')).not.toBeNull();

    resolveCatalog(fake.catalog);

    expect(await screen.findByText('Catalog present')).not.toBeNull();
  });
});
