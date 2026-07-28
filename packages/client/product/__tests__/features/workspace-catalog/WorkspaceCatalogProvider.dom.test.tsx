import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
vi.mock('@/features/workspace-picker', () => ({
  WorkspacePicker: () => null,
}));
vi.mock('@/features/editor/devtools/installEditorDevtools', () => ({
  installEditorDevtools: vi.fn(),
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
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  WorkspaceCatalogProvider,
  useWorkspaceCatalog,
  useCurrentTeam,
} from '@/features/workspace-catalog';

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
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => []),
    listWorkspaces: vi.fn(async (): Promise<readonly WorkspaceSummary[]> => []),
    createProject: vi.fn(),
    createWorkspace: vi.fn(
      async (input): Promise<Workspace> => ({
        ...input,
        sortKey: 'a',
        thumbnail: input.thumbnail ?? null,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      }),
    ),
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

function createService(
  createWorkspaceCatalog: () => Promise<WorkspaceCatalog>,
): WorkspaceCatalogService {
  const localService = createLocalProductServices().workspaceCatalog;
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
        {children}
      </WorkspaceCatalogProvider>
    </QueryClientProvider>
  );

  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

function CatalogReady() {
  useWorkspaceCatalog();
  return <p role='status'>Catalog ready</p>;
}

function CurrentTeamName() {
  const currentTeam = useCurrentTeam();
  if (currentTeam.isPending) return <p>Reading team</p>;
  if (currentTeam.isError) return <p role='alert'>Team failed</p>;
  return <p>{currentTeam.data.name}</p>;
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
        composition={{
          screens: { workspacePicker: CurrentTeamName },
          services: {
            workspaceCatalog: createService(createWorkspaceCatalog),
          },
        }}
      />,
    );

    expect(await screen.findByText('Default')).not.toBeNull();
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
    expect(fake.catalog.subscribe).toHaveBeenCalledOnce();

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

  it('shows factory failures without attempting to destroy a catalog', async () => {
    const failure = new Error('IndexedDB unavailable');
    const fake = createFakeCatalog();
    renderProvider(
      createService(async () => {
        throw failure;
      }),
      <CatalogReady />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      'IndexedDB unavailable',
    );
    expect(fake.catalog.destroy).not.toHaveBeenCalled();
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
    expect(createWorkspaceCatalog).toHaveBeenCalledTimes(2);
    expect(first.catalog.destroy).toHaveBeenCalledOnce();
    expect(first.catalog.subscribe).not.toHaveBeenCalled();
    expect(second.catalog.destroy).not.toHaveBeenCalled();
    expect(second.catalog.subscribe).toHaveBeenCalledTimes(2);
    expect(second.unsubscribe).toHaveBeenCalledOnce();

    view.unmount();

    await waitFor(() => expect(second.catalog.destroy).toHaveBeenCalledOnce());
    expect(second.unsubscribe).toHaveBeenCalledTimes(2);
  });
});
