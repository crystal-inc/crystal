import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';

const mocks = vi.hoisted(() => ({
  importFigFile: vi.fn(),
  importWebPage: vi.fn(),
}));

vi.mock('@/features/figma-import/importFigFile', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/figma-import/importFigFile')
    >();
  return { ...actual, importFigFile: mocks.importFigFile };
});

vi.mock('@/features/web-import/core/importWebPage', () => ({
  importWebPage: mocks.importWebPage,
}));

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const projectId = 'project-1' as ProjectId;
const projectLocation: WorkspaceLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId,
};

function project(
  options: {
    id?: ProjectId;
    name?: string;
    trashedAt?: number | null;
  } = {},
): Project {
  return {
    id: options.id ?? projectId,
    teamId: fakeTeamId,
    name: options.name ?? 'Launch',
    sortKey: 'launch',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: options.trashedAt ?? null,
  };
}

function workspaceSummary(id: string, name: string): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location: projectLocation,
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
    lastOpenedAt: null,
  };
}

function createdWorkspace(id: string, location: WorkspaceLocation): Workspace {
  return {
    ...workspaceSummary(id, 'Untitled'),
    location,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function goOffline() {
  onlineManager.setOnline(false);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: false,
  });
}

function renderProject(catalog: WorkspaceCatalog, id = projectId) {
  window.history.replaceState(null, '', `/projects/${id}`);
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

async function uploadFig(container: HTMLElement, name = 'Launch.fig') {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Project page did not render its .fig input');
  await userEvent.upload(input, new File([], name));
}

beforeEach(() => {
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: true,
  });
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Project page', () => {
  it('validates the project in the current Team and renders its exact workspace collection with an accessible breadcrumb', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async (teamId) => {
      expect(teamId).toBe(fakeTeamId);
      return [project()];
    });
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'project',
        teamId: fakeTeamId,
        projectId,
      });
      return [
        workspaceSummary('brief', 'Brief'),
        workspaceSummary('landing', 'Landing'),
      ];
    });
    renderProject(fake.catalog);

    const collection = await screen.findByRole('region', {
      name: 'Launch workspace collection',
    });
    const breadcrumb = within(collection).getByRole('navigation', {
      name: 'Breadcrumb',
    });
    const projectsLink = within(breadcrumb).getByRole('link', {
      name: 'Projects',
    });
    expect(projectsLink.getAttribute('href')).toBe('/projects');
    expect(
      within(collection).getAllByRole('heading', {
        level: 1,
        name: 'Launch',
      }),
    ).toHaveLength(1);
    expect(
      within(collection).queryByRole('heading', {
        level: 1,
        name: 'Projects',
      }),
    ).toBeNull();
    expect(
      within(collection)
        .getByRole('heading', { level: 1, name: 'Launch' })
        .closest('header'),
    ).toBe(collection.firstElementChild);
    const grid = await within(collection).findByRole('list', {
      name: 'Launch workspaces',
    });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(grid).getByRole('link', {
        name: 'Open Brief, Project workspace',
      }),
    ).toBeTruthy();
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce();

    await user.click(projectsLink);
    await waitFor(() => expect(window.location.pathname).toBe('/projects'));
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
  });

  it('keeps one Project h1 while the project lookup is loading', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(
      () => new Promise<readonly Project[]>(() => undefined),
    );
    renderProject(fake.catalog);

    const loading = await screen.findByRole('status', {
      name: 'Loading Project workspaces',
    });
    const collection = screen.getByRole('region', {
      name: 'Project workspace collection',
    });

    expect(
      within(collection).getAllByRole('heading', {
        level: 1,
        name: 'Project',
      }),
    ).toHaveLength(1);
    expect(within(collection).getByRole('status')).toBe(loading);
  });

  it('keeps one Project h1 when the project lookup fails', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => {
      throw new Error('catalog unavailable');
    });
    renderProject(fake.catalog);

    const alert = await screen.findByRole('alert');
    const collection = screen.getByRole('region', {
      name: 'Project workspace collection',
    });

    expect(
      within(collection).getAllByRole('heading', {
        level: 1,
        name: 'Project',
      }),
    ).toHaveLength(1);
    expect(within(collection).getByRole('alert')).toBe(alert);
  });

  it('keeps a long project name fully accessible while constraining its breadcrumb', async () => {
    const longName =
      'A very long launch project name that must stay within the fixed dashboard header';
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project({ name: longName }),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async () => []);
    renderProject(fake.catalog);

    const collection = await screen.findByRole('region', {
      name: `${longName} workspace collection`,
    });
    const heading = within(collection).getByRole('heading', {
      level: 1,
      name: longName,
    });
    const header = heading.closest('header');
    const breadcrumb = within(collection).getByRole('navigation', {
      name: 'Breadcrumb',
    });
    const breadcrumbList = breadcrumb.querySelector('ol');
    const breadcrumbItems = breadcrumb.querySelectorAll('li');

    expect(
      within(collection).getAllByRole('heading', { level: 1 }),
    ).toHaveLength(1);
    expect(heading.getAttribute('title')).toBe(longName);
    expect(heading.classList.contains('min-w-0')).toBe(true);
    expect(heading.classList.contains('truncate')).toBe(true);
    expect(header?.classList.contains('min-w-0')).toBe(true);
    expect(breadcrumb.classList.contains('min-w-0')).toBe(true);
    expect(breadcrumbList?.classList.contains('min-w-0')).toBe(true);
    expect(breadcrumbItems[0]?.classList.contains('shrink-0')).toBe(true);
    expect(breadcrumbItems[1]?.classList.contains('shrink-0')).toBe(true);
    expect(breadcrumbItems[2]?.classList.contains('min-w-0')).toBe(true);
  });

  it('uses the injected always mutation offline, creates Untitled at the exact Project placement, and navigates after canonical success', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    fake.catalog.createWorkspace = vi.fn(async (input) =>
      createdWorkspace('canonical-workspace', input.location),
    );
    goOffline();
    renderProject(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Workspace' }),
    );

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Untitled',
          location: projectLocation,
          actorId: fakeUserId,
        }),
      ),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Editor canonical-workspace',
      }),
    ).toBeTruthy();
  });

  it('keeps a failed workspace create visible on the project collection without navigation or retry', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    fake.catalog.createWorkspace = vi.fn(async () => {
      throw new Error('disk full');
    });
    renderProject(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Workspace' }),
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't create workspace",
    );
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe('/projects/project-1');
    expect(editorScreen).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Create Workspace' }),
    ).toBeTruthy();
  });

  it('passes the exact Project placement to .fig and web imports while preserving warning ownership', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    const figDispose = vi.fn();
    const webDispose = vi.fn();
    mocks.importFigFile.mockResolvedValue({
      workspaceId: 'fig-workspace',
      warnings: [
        {
          feature: 'Blend mode',
          reason: 'Unsupported blend mode was replaced.',
        },
      ],
      dispose: figDispose,
    });
    mocks.importWebPage.mockResolvedValue({
      workspaceId: 'web-workspace',
      warnings: ['A fixed element was flattened.'],
      dispose: webDispose,
    });
    const view = renderProject(fake.catalog);

    await screen.findByRole('button', { name: 'Import .fig' });
    await uploadFig(view.container);
    await waitFor(() =>
      expect(mocks.importFigFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Launch.fig' }),
        { catalog: fake.catalog, location: projectLocation },
      ),
    );
    expect((await screen.findByRole('status')).textContent).toContain(
      'Unsupported blend mode was replaced.',
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(figDispose).toHaveBeenCalledOnce();
    expect(editorScreen).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Import from web' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'glaze.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(mocks.importWebPage).toHaveBeenCalledWith('glaze.dev', {
        catalog: fake.catalog,
        location: projectLocation,
      }),
    );
    expect((await screen.findByRole('status')).textContent).toContain(
      'A fixed element was flattened.',
    );
    await user.click(screen.getByRole('button', { name: 'Open workspace' }));
    expect(
      await screen.findByRole('heading', { name: 'Editor web-workspace' }),
    ).toBeTruthy();
    expect(webDispose).not.toHaveBeenCalled();
  });

  it('disposes a web import that resolves after the Project collection unmounts without navigating', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    const result = deferred<{
      workspaceId: string;
      warnings: string[];
      dispose: () => void;
    }>();
    const dispose = vi.fn();
    mocks.importWebPage.mockReturnValue(result.promise);
    const view = renderProject(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'glaze.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(mocks.importWebPage).toHaveBeenCalledOnce());

    view.unmount();
    result.resolve({
      workspaceId: 'late-workspace',
      warnings: [],
      dispose,
    });

    await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('exposes project-workspace loading, retryable error, and empty states', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    fake.catalog.listWorkspaces = vi
      .fn()
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValueOnce([]);
    renderProject(fake.catalog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load Launch");
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No workspaces yet')).toBeTruthy();
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['unknown', [project({ id: 'different-project' as ProjectId })]],
    ['trashed', [project({ trashedAt: 99 })]],
    [
      'other-team-result',
      [{ ...project(), teamId: 'another-team' } as Project],
    ],
  ])(
    'renders an accessible not-found state with a real Projects link for %s projects',
    async (_case, projects) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => projects);
      renderProject(fake.catalog);

      const alert = await screen.findByRole('alert');
      const collection = screen.getByRole('region', {
        name: 'Project workspace collection',
      });
      expect(
        within(collection).getAllByRole('heading', {
          level: 1,
          name: 'Project',
        }),
      ).toHaveLength(1);
      expect(
        within(alert).getByRole('heading', {
          level: 2,
          name: 'Project not found',
        }),
      ).toBeTruthy();
      const backLink = within(alert).getByRole('link', {
        name: 'Back to Projects',
      });
      expect(backLink.getAttribute('href')).toBe('/projects');
      expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
    },
  );
});
