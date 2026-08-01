import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const projectId = 'parity-project' as ProjectId;

const launchProject: Project = {
  id: projectId,
  teamId: fakeTeamId,
  name: 'Launch',
  sortKey: 'launch',
  createdBy: fakeUserId,
  updatedBy: fakeUserId,
  createdAt: 1,
  updatedAt: 2,
  trashedAt: null,
};

function workspace(id: string, name: string): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location: {
      kind: 'project',
      teamId: fakeTeamId,
      projectId,
    },
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
    lastOpenedAt: 10,
  };
}

function renderRoute(
  path: '/recent' | '/drafts' | '/projects/parity-project',
  catalog: WorkspaceCatalog,
) {
  window.history.replaceState(null, '', path);
  catalog.destroy = vi.fn(async () => undefined);
  const localServices = createLocalProductServices();
  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Project collection parity', () => {
  it.each([
    {
      path: '/recent' as const,
      title: 'Recent',
      region: 'Recent workspace collection',
      grid: 'Recent workspaces',
      toolbar: 'Recent actions',
      actions: [],
    },
    {
      path: '/drafts' as const,
      title: 'Drafts',
      region: 'Drafts workspace collection',
      grid: 'Draft workspaces',
      toolbar: 'Drafts actions',
      actions: ['Create Workspace', 'Import .fig', 'Import from web'],
    },
    {
      path: '/projects/parity-project' as const,
      title: 'Launch',
      region: 'Launch workspace collection',
      grid: 'Launch workspaces',
      toolbar: 'Launch actions',
      actions: ['Create Workspace', 'Import .fig', 'Import from web'],
    },
  ])(
    'uses the same public collection/grid/card signature for $title',
    async ({ path, title, region, grid, toolbar, actions }) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => [launchProject]);
      fake.catalog.listWorkspaces = vi.fn(async () => [
        workspace('first', 'First workspace'),
        workspace('second', 'Second workspace'),
      ]);
      renderRoute(path, fake.catalog);

      const workspaceGrid = await screen.findByRole('list', { name: grid });
      await waitFor(() =>
        expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
      );
      const collection = screen.getByRole('region', { name: region });
      expect(within(collection).queryByRole('heading', { level: 1 })).toBeNull();
      const collectionToolbar = within(collection).getByRole('toolbar', {
        name: toolbar,
      });
      expect(within(collection).getAllByRole('toolbar')).toHaveLength(1);
      expect(
        within(collection).getAllByRole('list', { name: grid }),
      ).toHaveLength(1);
      expect(within(workspaceGrid).getAllByRole('listitem')).toHaveLength(2);
      expect(
        within(workspaceGrid)
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual(['/editor/first', '/editor/second']);
      expect(
        within(workspaceGrid)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual([
        'Actions for First workspace',
        'Actions for Second workspace',
      ]);

      expect(
        within(collectionToolbar)
          .queryAllByRole('button')
          .map((button) => button.textContent?.trim()),
      ).toEqual(actions);
      expect(
        within(collection).queryByRole('status', { name: /loading/i }),
      ).toBeNull();
      expect(within(collection).queryByRole('alert')).toBeNull();
    },
  );

  it.each([
    {
      path: '/recent' as const,
      region: 'Recent workspace collection',
      loading: 'Loading Recent workspaces',
    },
    {
      path: '/drafts' as const,
      region: 'Drafts workspace collection',
      loading: 'Loading Drafts workspaces',
    },
    {
      path: '/projects/parity-project' as const,
      region: 'Launch workspace collection',
      loading: 'Loading Launch workspaces',
    },
  ])(
    'keeps the shared loading state inside the $path collection frame',
    async ({ path, region, loading }) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => [launchProject]);
      fake.catalog.listWorkspaces = vi.fn(
        () => new Promise<readonly WorkspaceSummary[]>(() => undefined),
      );
      renderRoute(path, fake.catalog);

      const collection = await screen.findByRole('region', { name: region });
      expect(
        within(collection).getByRole('status', { name: loading }),
      ).toBeTruthy();
      expect(within(collection).getAllByRole('toolbar')).toHaveLength(1);
      expect(
        within(collection).queryByRole('list', { name: /workspaces$/i }),
      ).toBeNull();
    },
  );

  it('keeps Project error and empty states in the same collection frame and preserves its toolbar', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [launchProject]);
    fake.catalog.listWorkspaces = vi
      .fn()
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValueOnce([]);
    renderRoute('/projects/parity-project', fake.catalog);

    const alert = await screen.findByRole('alert');
    let collection = screen.getByRole('region', {
      name: 'Launch workspace collection',
    });
    expect(within(collection).getAllByRole('toolbar')).toHaveLength(1);
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No workspaces yet')).toBeTruthy();
    collection = screen.getByRole('region', {
      name: 'Launch workspace collection',
    });
    expect(within(collection).getAllByRole('toolbar')).toHaveLength(1);
    expect(
      within(collection).getByRole('button', { name: 'Create Workspace' }),
    ).toBeTruthy();
  });
});
