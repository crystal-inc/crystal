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

  it('gives Recent and Drafts the same public collection semantics', async () => {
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
    const recentShape = {
      pageTag: settledRecentPage.tagName,
      headingTag: within(settledRecentPage).getByRole('heading').tagName,
      toolbarTag: within(settledRecentPage).getByRole('toolbar').tagName,
      gridTag: recentGrid.tagName,
      cardTag: within(recentGrid).getByRole('listitem').tagName,
    };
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
    expect({
      pageTag: settledDraftsPage.tagName,
      headingTag: within(settledDraftsPage).getByRole('heading').tagName,
      toolbarTag: within(settledDraftsPage).getByRole('toolbar').tagName,
      gridTag: draftsGrid.tagName,
      cardTag: within(draftsGrid).getByRole('listitem').tagName,
    }).toEqual(recentShape);
  });

  it.each([['/recent', 'Recent'] as const, ['/drafts', 'Drafts'] as const])(
    'exposes an accessible loading state for %s',
    async (path, title) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listWorkspaces = vi.fn(
        () => new Promise<readonly WorkspaceSummary[]>(() => undefined),
      );

      renderCollection(path, fake.catalog);

      expect(
        await screen.findByRole('status', {
          name: `Loading ${title} workspaces`,
        }),
      ).toBeTruthy();
    },
  );

  it('surfaces a collection error and retries the real catalog query', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listWorkspaces = vi
      .fn()
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValueOnce([
        workspace('recovered-workspace', 'Recovered workspace'),
      ]);

    renderCollection('/recent', fake.catalog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load Recent");
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Recovered workspace')).toBeTruthy();
    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2),
    );
  });

  it('uses distinct empty copy and keeps Draft creation available', async () => {
    const recentFake = createFakeWorkspaceCatalog();
    renderCollection('/recent', recentFake.catalog);
    expect(
      await screen.findByText('No recently opened workspaces'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /create your first workspace/i }),
    ).toBeNull();
    cleanup();

    const draftsFake = createFakeWorkspaceCatalog();
    renderCollection('/drafts', draftsFake.catalog);
    expect(await screen.findByText('No drafts yet')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Create your first workspace' }),
    ).toBeTruthy();
  });
});
