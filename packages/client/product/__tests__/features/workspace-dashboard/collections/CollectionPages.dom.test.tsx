import {
  cleanup,
  fireEvent,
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
import { WorkspaceCard, WorkspaceGrid } from '@/features/workspace-dashboard';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const projectId = 'project-1' as ProjectId;

function workspace(
  id: string,
  name: string,
  options: {
    location?: WorkspaceSummary['location'];
    lastOpenedAt?: number | null;
    thumbnail?: string | null;
    updatedAt?: number;
  } = {},
): WorkspaceSummary {
  const updatedAt = options.updatedAt ?? 10;
  return {
    id: id as WorkspaceId,
    name,
    location: options.location ?? {
      kind: 'draft',
      teamId: fakeTeamId,
      ownerId: fakeUserId,
    },
    sortKey: id,
    thumbnail: options.thumbnail ?? null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt,
    trashedAt: null,
    lastOpenedAt: options.lastOpenedAt ?? null,
  };
}

function renderCollection(
  path: '/recent' | '/drafts',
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

describe('workspace collection pages', () => {
  it('composes an accessible editor link and optional card action slot', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('linked-workspace', 'Linked workspace')}
          onNavigate={onNavigate}
        >
          <button type='button'>Card actions</button>
        </WorkspaceCard>
      </WorkspaceGrid>,
    );

    const link = screen.getByRole('link', {
      name: 'Open Linked workspace, Draft',
    });
    expect(link.getAttribute('href')).toBe('/editor/linked-workspace');
    expect(screen.getByRole('button', { name: 'Card actions' })).toBeTruthy();
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith('linked-workspace');
    onNavigate.mockClear();
    link.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    });
    fireEvent.click(link, { metaKey: true });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('falls back to the generated preview when a persisted thumbnail cannot load', () => {
    const view = render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('thumbnail-workspace', 'Lost thumbnail', {
            thumbnail: 'thumbnail:missing',
          })}
          onNavigate={vi.fn()}
        />
      </WorkspaceGrid>,
    );
    const image = view.container.querySelector('img');
    if (!image) throw new Error('WorkspaceCard did not use the thumbnail');
    const preview = image.parentElement;
    if (!preview) throw new Error('WorkspaceCard did not render its preview');

    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(preview.classList.contains('transition-all')).toBe(false);
    expect(
      preview.classList.contains(
        'transition-[transform,box-shadow,--tw-ring-color]',
      ),
    ).toBe(true);
    expect(preview.classList.contains('motion-reduce:transition-none')).toBe(
      true,
    );
    expect(
      preview.classList.contains('motion-reduce:group-hover:translate-y-0'),
    ).toBe(true);

    fireEvent.error(image);

    expect(view.container.querySelector('img')).toBeNull();
    expect(screen.getByText('L')).toBeTruthy();
  });

  it('renders Recent catalog workspaces in visit order without project entities or ambiguous actions', async () => {
    const fake = createFakeWorkspaceCatalog();
    const forbiddenProject: Project = {
      id: projectId,
      teamId: fakeTeamId,
      name: 'Project entity must not render',
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    };
    fake.catalog.listProjects = vi.fn(async () => [forbiddenProject]);
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'recent',
        teamId: fakeTeamId,
        userId: fakeUserId,
      });
      return [
        workspace('newest-project-workspace', 'Newest project workspace', {
          location: {
            kind: 'project',
            teamId: fakeTeamId,
            projectId,
          },
          lastOpenedAt: 300,
        }),
        workspace('tie-first', 'Tie first', { lastOpenedAt: 200 }),
        workspace('tie-second', 'Tie second', { lastOpenedAt: 200 }),
        workspace('oldest-draft', 'Oldest draft', { lastOpenedAt: 100 }),
      ];
    });

    renderCollection('/recent', fake.catalog);

    await screen.findByRole('region', {
      name: 'Recent workspace collection',
    });
    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
    );
    const grid = await screen.findByRole('list', {
      name: 'Recent workspaces',
    });
    expect(
      within(grid)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      expect.stringContaining('Newest project workspace'),
      expect.stringContaining('Tie first'),
      expect.stringContaining('Tie second'),
      expect.stringContaining('Oldest draft'),
    ]);
    expect(fake.catalog.listProjects).not.toHaveBeenCalled();
    expect(screen.queryByText('Project entity must not render')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /create workspace/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /import/i })).toBeNull();
  });

  it('asks the catalog for current-user Drafts and renders different results', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'drafts',
        teamId: fakeTeamId,
        userId: fakeUserId,
      });
      return [
        workspace('current-user-draft', 'Current user draft'),
        workspace('another-current-user-draft', 'Another current user draft'),
      ];
    });

    renderCollection('/drafts', fake.catalog);

    await screen.findByRole('region', {
      name: 'Drafts workspace collection',
    });
    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
    );
    const grid = await screen.findByRole('list', {
      name: 'Draft workspaces',
    });
    expect(within(grid).getByText('Current user draft')).toBeTruthy();
    expect(within(grid).getByText('Another current user draft')).toBeTruthy();
    expect(screen.queryByText('Newest project workspace')).toBeNull();
  });

  it('gives populated Recent and Drafts the same public collection semantics while keeping actions in the Drafts toolbar', async () => {
    const recentFake = createFakeWorkspaceCatalog();
    recentFake.catalog.listWorkspaces = vi.fn(async () => [
      workspace('recent-card', 'Recent card', { lastOpenedAt: 20 }),
    ]);
    const recentView = renderCollection('/recent', recentFake.catalog);
    await screen.findByRole('region', {
      name: 'Recent workspace collection',
    });
    const recentGrid = await screen.findByRole('list', {
      name: 'Recent workspaces',
    });
    const settledRecentPage = screen.getByRole('region', {
      name: 'Recent workspace collection',
    });
    expect(
      within(settledRecentPage).getByRole('heading', { name: 'Recent' }),
    ).toBeTruthy();
    const recentToolbar = within(settledRecentPage).getByRole('toolbar', {
      name: 'Recent actions',
    });
    expect(recentToolbar.children).toHaveLength(0);
    expect(within(settledRecentPage).getByRole('list')).toBe(recentGrid);
    const recentCard = within(recentGrid).getByRole('listitem');
    expect(
      within(recentCard).getByRole('link', {
        name: 'Open Recent card, Draft',
      }),
    ).toBeTruthy();
    recentView.unmount();

    const draftsFake = createFakeWorkspaceCatalog();
    draftsFake.catalog.listWorkspaces = vi.fn(async () => [
      workspace('draft-card', 'Draft card'),
    ]);
    renderCollection('/drafts', draftsFake.catalog);
    await screen.findByRole('region', {
      name: 'Drafts workspace collection',
    });
    const draftsGrid = await screen.findByRole('list', {
      name: 'Draft workspaces',
    });

    const settledDraftsPage = screen.getByRole('region', {
      name: 'Drafts workspace collection',
    });
    expect(
      within(settledDraftsPage).getByRole('heading', { name: 'Drafts' }),
    ).toBeTruthy();
    const draftsToolbar = within(settledDraftsPage).getByRole('toolbar', {
      name: 'Drafts actions',
    });
    expect(
      within(draftsToolbar).getByRole('button', {
        name: 'Create Workspace',
      }),
    ).toBeTruthy();
    expect(
      within(draftsToolbar).getByRole('button', { name: 'Import .fig' }),
    ).toBeTruthy();
    expect(
      within(draftsToolbar).getByRole('button', { name: 'Import from web' }),
    ).toBeTruthy();
    expect(within(settledDraftsPage).getByRole('list')).toBe(draftsGrid);
    const draftsCard = within(draftsGrid).getByRole('listitem');
    expect(
      within(draftsCard).getByRole('link', {
        name: 'Open Draft card, Draft',
      }),
    ).toBeTruthy();
  });

  it.each([['/recent', 'Recent'] as const, ['/drafts', 'Drafts'] as const])(
    'exposes an accessible loading state for %s',
    async (path, title) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listWorkspaces = vi.fn(
        () => new Promise<readonly WorkspaceSummary[]>(() => undefined),
      );

      renderCollection(path, fake.catalog);

      const loading = await screen.findByRole('status', {
        name: `Loading ${title} workspaces`,
      });
      const collection = screen.getByRole('region', {
        name: `${title} workspace collection`,
      });
      expect(
        within(collection).getByRole('heading', { name: title }),
      ).toBeTruthy();
      expect(
        within(collection).getByRole('status', {
          name: `Loading ${title} workspaces`,
        }),
      ).toBe(loading);
    },
  );

  it.each([['/recent', 'Recent'] as const, ['/drafts', 'Drafts'] as const])(
    'surfaces a collection error for %s and retries the real catalog query',
    async (path, title) => {
      const user = userEvent.setup();
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listWorkspaces = vi
        .fn()
        .mockRejectedValueOnce(new Error('catalog unavailable'))
        .mockResolvedValueOnce([
          workspace('recovered-workspace', 'Recovered workspace'),
        ]);

      renderCollection(path, fake.catalog);

      const alert = await screen.findByRole('alert');
      const collection = screen.getByRole('region', {
        name: `${title} workspace collection`,
      });
      expect(
        within(collection).getByRole('heading', { name: title }),
      ).toBeTruthy();
      expect(within(collection).getByRole('alert')).toBe(alert);
      expect(alert.textContent).toContain(`Couldn't load ${title}`);
      await user.click(
        within(alert).getByRole('button', { name: 'Try again' }),
      );

      expect(await screen.findByText('Recovered workspace')).toBeTruthy();
      await waitFor(() =>
        expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2),
      );
    },
  );

  it('uses distinct empty copy and keeps Draft creation available', async () => {
    const recentFake = createFakeWorkspaceCatalog();
    renderCollection('/recent', recentFake.catalog);
    expect(
      await screen.findByText('No recently opened workspaces'),
    ).toBeTruthy();
    const recentCollection = screen.getByRole('region', {
      name: 'Recent workspace collection',
    });
    expect(
      within(recentCollection).getByRole('heading', { name: 'Recent' }),
    ).toBeTruthy();
    expect(
      within(recentCollection).getByText('No recently opened workspaces'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /create your first workspace/i }),
    ).toBeNull();
    cleanup();

    const draftsFake = createFakeWorkspaceCatalog();
    renderCollection('/drafts', draftsFake.catalog);
    expect(await screen.findByText('No drafts yet')).toBeTruthy();
    const draftsCollection = screen.getByRole('region', {
      name: 'Drafts workspace collection',
    });
    expect(
      within(draftsCollection).getByRole('heading', { name: 'Drafts' }),
    ).toBeTruthy();
    expect(within(draftsCollection).getByText('No drafts yet')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Create your first workspace' }),
    ).toBeTruthy();
  });
});
