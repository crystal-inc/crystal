import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CreateProjectInput,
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
} from '../../workspace-catalog/fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

function project(
  id: string,
  name: string,
  trashedAt: number | null = null,
): Project {
  return {
    id: id as ProjectId,
    teamId: fakeTeamId,
    name,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt,
  };
}

function createdProject(input: CreateProjectInput, id: string): Project {
  return {
    ...project(id, input.name),
    teamId: input.teamId,
    createdBy: input.actorId,
    updatedBy: input.actorId,
    createdAt: input.at,
    updatedAt: input.at,
  };
}

function workspace(
  id: string,
  name: string,
  projectId: ProjectId,
  trashedAt: number | null = null,
): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location: { kind: 'project', teamId: fakeTeamId, projectId },
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt,
    lastOpenedAt: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function renderProjects(catalog: WorkspaceCatalog) {
  window.history.replaceState(null, '', '/projects');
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

function goOffline() {
  onlineManager.setOnline(false);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: false,
  });
}

beforeEach(() => {
  onlineManager.setOnline(true);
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

describe('Projects page', () => {
  it('creates a trimmed project and navigates with the catalog canonical ID', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createProject = vi.fn(async (input) =>
      createdProject(input, 'canonical-project'),
    );
    renderProjects(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Project' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Create project' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Project name' }),
      '  Launch site  ',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(fake.catalog.createProject).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: fakeTeamId,
          name: 'Launch site',
          actorId: fakeUserId,
        }),
      ),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/canonical-project'),
    );
    expect(screen.queryByRole('dialog', { name: 'Create project' })).toBeNull();
  });

  it('keeps a failed creation dialog open, exposes the error, and does not navigate or retry', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createProject = vi.fn(async () => {
      throw new Error('disk full');
    });
    renderProjects(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Project' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Create project' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Project name' }),
      'Launch',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      "Couldn't create project",
    );
    expect(fake.catalog.createProject).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe('/projects');
    expect(screen.getByRole('dialog', { name: 'Create project' })).toBeTruthy();
  });

  it('runs the injected always/no-retry project mutation while offline', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createProject = vi.fn(async (input) =>
      createdProject(input, 'offline-project'),
    );
    renderProjects(fake.catalog);
    const createProject = await screen.findByRole('button', {
      name: 'Create Project',
    });
    goOffline();

    await user.click(createProject);
    await user.type(
      screen.getByRole('textbox', { name: 'Project name' }),
      'Offline',
    );
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(fake.catalog.createProject).toHaveBeenCalledOnce(),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/offline-project'),
    );
  });

  it('keeps a pending creation mounted through Escape and navigates after canonical success', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const pendingProject = deferred<Project>();
    fake.catalog.createProject = vi.fn(() => pendingProject.promise);
    renderProjects(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Project' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Create project' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Project name' }),
      'Escape proof',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(fake.catalog.createProject).toHaveBeenCalledOnce(),
    );

    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(screen.getByRole('dialog', { name: 'Create project' })).toBe(dialog);
    await act(async () => {
      pendingProject.resolve(project('escape-project', 'Escape proof'));
      await pendingProject.promise;
    });
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/escape-project'),
    );
  });

  it('keeps a pending creation mounted through an outside pointer-down and navigates after canonical success', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const pendingProject = deferred<Project>();
    fake.catalog.createProject = vi.fn(() => pendingProject.promise);
    renderProjects(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Project' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Create project' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Project name' }),
      'Outside proof',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(fake.catalog.createProject).toHaveBeenCalledOnce(),
    );

    fireEvent.pointerDown(dialog);

    expect(screen.getByRole('dialog', { name: 'Create project' })).toBe(dialog);
    await act(async () => {
      pendingProject.resolve(project('outside-project', 'Outside proof'));
      await pendingProject.promise;
    });
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/outside-project'),
    );
  });

  it('exposes an accessible project-list loading state', async () => {
    const fake = createFakeWorkspaceCatalog();
    const pendingProjects = deferred<readonly Project[]>();
    fake.catalog.listProjects = vi.fn(() => pendingProjects.promise);
    renderProjects(fake.catalog);

    const loading = await screen.findByRole('status', {
      name: 'Loading Projects',
    });
    const collection = screen.getByRole('region', {
      name: 'Projects collection',
    });
    expect(within(collection).queryByRole('heading', { level: 1 })).toBeNull();
    expect(within(collection).getByRole('status')).toBe(loading);
  });

  it('surfaces a project-list error and retries the real catalog query', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => {
      throw new Error('catalog unavailable');
    });
    renderProjects(fake.catalog);

    const collection = await screen.findByRole('region', {
      name: 'Projects collection',
    });
    const errorMessage = await screen.findByText("Couldn't load Projects.");
    const alert = errorMessage.closest('[role="alert"]');
    if (!alert) throw new Error('Project error is not exposed as an alert');
    expect(within(collection).queryByRole('heading', { level: 1 })).toBeNull();

    fake.catalog.listProjects = vi.fn(async () => []);
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
  });

  it('renders an honest empty state without Team creation UI', async () => {
    const fake = createFakeWorkspaceCatalog();
    renderProjects(fake.catalog);

    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /create team/i })).toBeNull();
  });

  it('renders every non-trashed workspace as a decorative compressed preview with one real project link', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const launch = project('launch', 'Launch');
    fake.catalog.listProjects = vi.fn(async () => [launch]);
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'project',
        teamId: fakeTeamId,
        projectId: launch.id,
      });
      return [
        workspace('one', 'One', launch.id),
        workspace('two', 'Two', launch.id),
        workspace('three', 'Three', launch.id),
        workspace('four', 'Four', launch.id),
        workspace('trashed', 'Trashed', launch.id, 99),
      ];
    });
    const view = renderProjects(fake.catalog);

    const grid = await screen.findByRole('list', { name: 'Projects' });
    const card = within(grid).getByRole('listitem');
    const link = await within(card).findByRole('link', {
      name: /open launch, 4 workspaces/i,
    });
    expect(link.getAttribute('href')).toBe('/projects/launch');
    expect(within(link).getByText('4 workspaces')).toBeTruthy();
    expect(
      within(link).getByText('Workspaces: One, Two, Three, Four'),
    ).toBeTruthy();
    expect(within(link).queryByText(/Trashed/)).toBeNull();

    const decorativePreviews = Array.from(
      link.querySelectorAll<HTMLElement>('[aria-hidden="true"]'),
    ).filter((element) => element.style.backgroundImage.length > 0);
    expect(decorativePreviews).toHaveLength(4);
    expect(link.querySelector('[aria-hidden="true"][aria-label]')).toBeNull();
    expect(within(link).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
    expect(
      view.container.querySelector('[aria-roledescription="carousel"]'),
    ).toBeNull();

    link.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    });
    fireEvent.click(link, { metaKey: true });
    expect(window.location.pathname).toBe('/projects');

    await user.click(link);
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/launch'),
    );
  });

  it('states honestly when a project has zero workspaces and has no duplicate collection landmarks', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project('empty', 'Empty project'),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async () => []);
    renderProjects(fake.catalog);

    const link = await screen.findByRole('link', {
      name: 'Open Empty project, no workspaces',
    });
    expect(within(link).getByText('No workspaces')).toBeTruthy();
    expect(
      screen.getAllByRole('region', { name: 'Projects collection' }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('toolbar', { name: 'Projects actions' }),
    ).toHaveLength(1);
  });

  it('renders only non-trashed projects that belong to the current Team', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project('current', 'Current Team project'),
      project('trashed-project', 'Trashed project', 99),
      {
        ...project('other-team', 'Other Team project'),
        teamId: 'other-team',
      } as Project,
    ]);
    fake.catalog.listWorkspaces = vi.fn(async () => []);
    renderProjects(fake.catalog);

    expect(
      await screen.findByRole('link', {
        name: 'Open Current Team project, no workspaces',
      }),
    ).toBeTruthy();
    expect(screen.queryByText('Trashed project')).toBeNull();
    expect(
      within(
        screen.getByRole('region', { name: 'Projects collection' }),
      ).queryByText('Other Team project'),
    ).toBeNull();
  });
});
