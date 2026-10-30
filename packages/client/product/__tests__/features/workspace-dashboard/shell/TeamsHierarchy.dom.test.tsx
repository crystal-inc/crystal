import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../onboarding/_existingAccountRpc';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { Project, ProjectId, TeamId, TeamSummary } from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';

// This is a dashboard/catalog navigation test; the editor transport has its own guarded integration suite.
vi.mock(
  '@/features/editor/core/workspace/WorkspaceRealtimeProvider',
  async (original) => ({
    ...(await original<
      typeof import('@/features/editor/core/workspace/WorkspaceRealtimeProvider')
    >()),
    WorkspaceRealtimeProvider: ({ children }: { children: React.ReactNode }) =>
      children,
  }),
);
const dispose: Array<() => void> = [];
afterEach(() => {
  cleanup();
  dispose.splice(0).forEach((close) => close());
  window.history.replaceState(null, '', '/');
});
function fixture(path: string) {
  const fake = createFakeWorkspaceCatalog();
  const teams: TeamSummary[] = ['Alpha', 'Beta'].map((name) => ({
    ...fake.team,
    id: name as TeamId,
    name,
    authority: 'local',
    description: null,
    avatar: null,
    role: null,
    contentAccess: null,
    capabilities: null,
  }));
  const projects: Project[] = ['First project', 'Branding'].map((name, i) => ({
    id: `alpha-project-${i}` as ProjectId,
    teamId: 'Alpha' as TeamId,
    name,
    sortKey: String(i),
    createdBy: fake.identity.userId,
    updatedBy: fake.identity.userId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
  }));
  projects.push({
    ...projects[0]!,
    id: 'beta-project' as ProjectId,
    teamId: 'Beta' as TeamId,
    name: 'Other team project',
  });
  vi.mocked(fake.catalog.listTeams).mockResolvedValue(teams);
  let current = teams[1]!;
  vi.mocked(fake.catalog.getCurrentTeam).mockImplementation(
    async () => current,
  );
  vi.mocked(fake.catalog.setCurrentTeam).mockImplementation(async (id) => {
    current = teams.find((team) => team.id === id)!;
  });
  vi.mocked(fake.catalog.listProjects).mockImplementation(async (id) =>
    projects.filter((project) => project.teamId === id),
  );
  const listeners = new Set<() => void>();
  vi.mocked(fake.catalog.subscribe).mockImplementation((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  vi.mocked(fake.catalog.createProject).mockImplementation(async (input) => {
    const project: Project = {
      id: input.id,
      teamId: input.teamId,
      name: input.name,
      sortKey: String(projects.length),
      createdBy: input.actorId,
      updatedBy: input.actorId,
      createdAt: input.at,
      updatedAt: input.at,
      trashedAt: null,
    };
    projects.push(project);
    listeners.forEach((listener) => listener());
    return project;
  });
  const create = vi
    .mocked(fake.catalog.createWorkspace)
    .getMockImplementation()!;
  vi.mocked(fake.catalog.createWorkspace).mockImplementation(async (input) => {
    dispose.push(() => {
      claimImportHandoff(input.id);
    });
    return create(input);
  });
  window.history.replaceState(null, '', path);
  const local = createTestProductServices();
  render(
    <ProductApp
      composition={createTestProductComposition({
        screens: {
          editor: ({ workspaceId }: { workspaceId: string }) => (
            <h1>Editor {workspaceId}</h1>
          ),
        },
        services: {
          agent: local.agent,
          workspacePreview: local.workspacePreview,
          auth: signedInProductAuth(),
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => fake.catalog,
          },
        },
      })}
    />,
  );
  return {
    fake,
    user: userEvent.setup(),
    projects,
    emit: () => listeners.forEach((listener) => listener()),
  };
}
it('hierarchy: creating a file from a team requires an explicit project and uses that route team instead of the remembered team', async () => {
  const app = fixture('/teams/Alpha');
  await screen.findByRole('heading', { name: 'Alpha' });
  await app.user.click(
    screen.getByRole('button', { name: /^New (workspace|file)$/ }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'New file' }),
  );
  const project = dialog.getByRole('combobox', { name: 'Project' });
  expect((project as HTMLSelectElement).value).toBe('');
  expect(app.fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(
    dialog
      .getByRole('button', { name: 'Create file' })
      .hasAttribute('disabled'),
  ).toBe(true);
  await app.user.selectOptions(project, 'alpha-project-1');
  await app.user.click(
    await dialog.findByRole('button', { name: 'Create file' }),
  );
  await waitFor(() =>
    expect(app.fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        location: {
          kind: 'project',
          teamId: 'Alpha',
          projectId: 'alpha-project-1',
        },
      }),
    ),
  );
  await screen.findByRole('heading', { name: /^Editor / });
  expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
});
it('hierarchy: a new file from personal Drafts stays personal even when a team preference exists', async () => {
  const app = fixture('/drafts');
  await screen.findByRole('heading', { name: 'Drafts' });
  await app.user.click(
    screen.getByRole('button', { name: /^New (workspace|file)$/ }),
  );
  await waitFor(() =>
    expect(app.fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { kind: 'draft', userId: app.fake.identity.userId },
      }),
    ),
  );
  await screen.findByRole('heading', { name: /^Editor / });
});
it('hierarchy: the sidebar groups projects under their actual team independently of the remembered team', async () => {
  fixture('/teams/Alpha');
  await screen.findByRole('heading', { name: 'Alpha' });
  const sidebar = within(
    screen.getByRole('navigation', { name: 'Dashboard navigation' }),
  );
  const group = within(sidebar.getByRole('group', { name: 'Alpha projects' }));
  expect(group.getByRole('button', { name: 'Branding' })).toBeTruthy();
  expect(sidebar.getByRole('button', { name: 'Open Beta' })).toBeTruthy();
  expect(sidebar.getByRole('heading', { name: 'Personal' })).toBeTruthy();
});

it('hierarchy: opening a project from another local collection selects its owning team before creating a file', async () => {
  const app = fixture('/');
  await screen.findByRole('heading', { name: 'Recents' });
  await app.user.click(
    await screen.findByRole('button', { name: 'Expand Alpha' }),
  );
  await app.user.click(await screen.findByRole('button', { name: 'Branding' }));
  await screen.findByRole('heading', { name: 'Branding' });
  expect(app.fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Alpha');
  expect(
    screen.getByRole('navigation', { name: 'Project location' }).textContent,
  ).toContain('Alpha');
  await app.user.click(screen.getByRole('button', { name: 'New file' }));
  await waitFor(() =>
    expect(app.fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        location: {
          kind: 'project',
          teamId: 'Alpha',
          projectId: 'alpha-project-1',
        },
      }),
    ),
  );
  await screen.findByRole('heading', { name: /^Editor / });
});

it('hierarchy: Recents names its current location and creates only after the project is chosen explicitly', async () => {
  const app = fixture('/');
  await screen.findByRole('heading', { name: 'Recents' });
  expect(screen.getByLabelText('Recent files location').textContent).toBe(
    'Beta',
  );
  expect(
    screen.getByRole('button', { name: 'Switch team: Beta' }),
  ).toBeTruthy();
  await app.user.click(screen.getByRole('button', { name: 'New file' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'New file' }),
  );
  expect(
    (dialog.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement)
      .value,
  ).toBe('');
  expect(app.fake.catalog.createWorkspace).not.toHaveBeenCalled();
});

it('hierarchy: refreshing the project list while file creation is pending keeps the original creation observer and canonical navigation', async () => {
  const app = fixture('/teams/Alpha');
  const originalCreate = vi
    .mocked(app.fake.catalog.createWorkspace)
    .getMockImplementation()!;
  let releaseWrite!: () => void;
  const write = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  vi.mocked(app.fake.catalog.createWorkspace).mockImplementation(
    async (input) => {
      await write;
      return originalCreate(input);
    },
  );
  let releaseRead!: () => void;
  const read = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  try {
    await screen.findByRole('heading', { name: 'Alpha' });
    await app.user.click(screen.getByRole('button', { name: 'New file' }));
    await app.user.selectOptions(
      screen.getByRole('combobox', { name: 'Project' }),
      'alpha-project-1',
    );
    await app.user.click(screen.getByRole('button', { name: 'Create file' }));
    await waitFor(() =>
      expect(app.fake.catalog.createWorkspace).toHaveBeenCalledOnce(),
    );
    const originalRead = vi
      .mocked(app.fake.catalog.listProjects)
      .getMockImplementation()!;
    vi.mocked(app.fake.catalog.listProjects).mockImplementation(async (id) => {
      await read;
      return originalRead(id);
    });
    app.emit();
    await waitFor(() =>
      expect(app.fake.catalog.listProjects).toHaveBeenCalledTimes(2),
    );
    releaseWrite();
    await screen.findByRole('heading', { name: /^Editor / });
    expect(app.fake.catalog.createWorkspace).toHaveBeenCalledOnce();
  } finally {
    releaseRead();
    releaseWrite();
  }
});

it.each(['sidebar', 'team page'] as const)(
  'hierarchy: creating a project in Alpha from the %s opens its actual parent despite the Beta preference',
  async (origin) => {
    const app = fixture(origin === 'sidebar' ? '/' : '/teams/Alpha');
    await screen.findByRole('heading', {
      name: origin === 'sidebar' ? 'Recents' : 'Alpha',
    });
    if (origin === 'sidebar') {
      await app.user.click(
        screen.getByRole('button', { name: 'Expand Alpha' }),
      );
      await app.user.click(
        within(screen.getByRole('group', { name: 'Alpha projects' })).getByRole(
          'button',
          { name: 'New project' },
        ),
      );
    } else {
      await app.user.click(
        within(screen.getByRole('region', { name: 'Team projects' })).getByRole(
          'button',
          { name: 'New project' },
        ),
      );
    }
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Create project' }),
    );
    await app.user.type(
      dialog.getByRole('textbox', { name: 'Project name' }),
      'Campaign',
    );
    await app.user.click(
      dialog.getByRole('button', { name: 'Create project' }),
    );
    await waitFor(() =>
      expect(app.fake.catalog.createProject).toHaveBeenCalledWith(
        expect.objectContaining({ teamId: 'Alpha', name: 'Campaign' }),
      ),
    );
    await screen.findByRole('heading', { name: 'Campaign' });
    expect(app.fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Alpha');
    expect(
      screen.getByRole('navigation', { name: 'Project location' }).textContent,
    ).toContain('Alpha');
    await app.user.click(screen.getByRole('button', { name: 'New file' }));
    const created = app.projects.find(
      (project) => project.name === 'Campaign',
    )!;
    await waitFor(() =>
      expect(app.fake.catalog.createWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          location: { kind: 'project', teamId: 'Alpha', projectId: created.id },
        }),
      ),
    );
    await screen.findByRole('heading', { name: /^Editor / });
  },
);

it('hierarchy: an accepted project creation cannot change local selection or open a project after newer navigation', async () => {
  const app = fixture('/');
  const create = vi
    .mocked(app.fake.catalog.createProject)
    .getMockImplementation()!;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(app.fake.catalog.createProject).mockImplementation(
    async (input) => {
      await pending;
      return create(input);
    },
  );
  try {
    await screen.findByRole('heading', { name: 'Recents' });
    await app.user.click(screen.getByRole('button', { name: 'Expand Alpha' }));
    await app.user.click(
      within(screen.getByRole('group', { name: 'Alpha projects' })).getByRole(
        'button',
        { name: 'New project' },
      ),
    );
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Create project' }),
    );
    await app.user.type(
      dialog.getByRole('textbox', { name: 'Project name' }),
      'Late project',
    );
    await app.user.click(
      dialog.getByRole('button', { name: 'Create project' }),
    );
    await waitFor(() =>
      expect(app.fake.catalog.createProject).toHaveBeenCalledOnce(),
    );
    await act(async () => {
      window.history.pushState(null, '', '/drafts');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(window.location.pathname).toBe('/drafts');
    await act(async () => {
      release();
      await pending;
    });
    await screen.findByRole('heading', { name: 'Drafts' });
    await waitFor(() =>
      expect(
        app.projects.some((project) => project.name === 'Late project'),
      ).toBe(true),
    );
    expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/drafts');
  } finally {
    release();
  }
});
