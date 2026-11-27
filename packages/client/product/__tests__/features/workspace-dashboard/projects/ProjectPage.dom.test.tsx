import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import {
  registerImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
  CommittedWorkspaceError,
} from '@/features/workspace-catalog';
import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import '../../onboarding/_existingAccountRpc';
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
  Project,
  ProjectId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';
import { getToastsSnapshot } from '@repo/ui-kit/feedback/notify';

const mocks = vi.hoisted(() => ({
  importFigFile: vi.fn(),
  importPenpotFile: vi.fn(),
  importCrystalFile: vi.fn(),
  importWebPage: vi.fn(),
}));

vi.mock('@/features/figma-import/importFigFile', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/figma-import/importFigFile')
    >();
  return { ...actual, importFigFile: mocks.importFigFile };
});

vi.mock(
  '@/features/penpot-import/importPenpotFile',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/penpot-import/importPenpotFile')
    >()),
    importPenpotFile: mocks.importPenpotFile,
  }),
);

vi.mock('@/features/crystal-file/importCrystalFile', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/crystal-file/importCrystalFile')
    >();
  return { ...actual, importCrystalFile: mocks.importCrystalFile };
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
const projectLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId,
} satisfies WorkspaceLocation;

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
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
    />,
  );
}

/** The project's importers live in the bar's Import menu: opened on demand, as a reader would. */
const IMPORT_MENU = /^Import into /;
async function findImporter(name: string) {
  if (!screen.queryByRole('dialog', { name: 'Import a file' }))
    await userEvent.click(
      await screen.findByRole('button', { name: IMPORT_MENU }),
    );
  return screen.findByRole('button', { name });
}
function getImporter(name: string) {
  return screen.getByRole('button', { name });
}
function queryImporter(name: string) {
  return screen.queryByRole('button', { name });
}

async function uploadFig(name = 'Launch.fig') {
  const file = new File([], name);
  hostPickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [
      { name, size: file.size, mediaType: file.type, toFile: async () => file },
    ],
  });
  await userEvent.click(await findImporter('Import .fig'));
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
  it('validates the project in the current Team and renders its exact file collection', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async (teamId) => {
      expect(teamId).toBe(fakeTeamId);
      return [project()];
    });
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      if (query.kind === 'favorites') {
        expect(query).toEqual({ kind: 'favorites', userId: fakeUserId });
        return [];
      }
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
      name: 'Launch file collection',
    });
    const grid = await within(collection).findByRole('list', {
      name: 'Launch files',
    });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(grid).getByRole('link', {
        name: 'Open Brief, Project file',
      }),
    ).toBeTruthy();
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
    // The sidebar's Drafts count reads Drafts on its own; this page reads the rest.
    expect(
      vi
        .mocked(fake.catalog.listWorkspaces)
        .mock.calls.filter(([query]) => query.kind !== 'drafts'),
    ).toHaveLength(2);
    expect(
      vi
        .mocked(fake.catalog.listWorkspaces)
        .mock.calls.filter(([query]) => query.kind === 'project'),
    ).toHaveLength(1);
    expect(
      vi
        .mocked(fake.catalog.listWorkspaces)
        .mock.calls.filter(([query]) => query.kind === 'favorites'),
    ).toHaveLength(1);

    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
  });

  it('exposes loading while the project lookup is pending', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(
      () => new Promise<readonly Project[]>(() => undefined),
    );
    renderProject(fake.catalog);

    const loading = await screen.findByRole('status', {
      name: 'Loading Project files',
    });
    const collection = screen.getByRole('region', {
      name: 'Project file collection',
    });

    expect(within(collection).getByRole('status')).toBe(loading);
  });

  it('exposes an alert when the project lookup fails', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => {
      throw new Error('catalog unavailable');
    });
    renderProject(fake.catalog);

    await screen.findByRole('region', {
      name: 'Project file collection',
    });
    const errorMessage = await screen.findByText("Couldn't load Project.");
    const alert = errorMessage.closest('[role="alert"]');

    expect(alert).not.toBeNull();
  });

  it('keeps a long project name available through the collection landmark', async () => {
    const longName =
      'A very long launch project name that must stay within the fixed dashboard header';
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project({ name: longName }),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async () => []);
    renderProject(fake.catalog);

    const collection = await screen.findByRole('region', {
      name: `${longName} file collection`,
    });
    expect(collection.getAttribute('aria-label')).toBe(
      `${longName} file collection`,
    );
  });

  it('uses the injected always mutation offline, creates Untitled at the exact Project placement, and navigates after canonical success', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    fake.catalog.createWorkspace = vi.fn(async (input) =>
      createdWorkspace('canonical-workspace', input.location),
    );
    renderProject(fake.catalog);
    const create = await screen.findByRole('button', {
      name: 'New file',
    });
    goOffline();
    await user.click(create);

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Untitled',
          location: projectLocation,
          actorId: fakeUserId,
        }),
      ),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/canonical-workspace'),
    );
  });

  it('keeps a failed workspace create visible on the project collection without navigation or retry', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    fake.catalog.createWorkspace = vi.fn(async () => {
      throw new Error('disk full');
    });
    renderProject(fake.catalog);

    await user.click(await screen.findByRole('button', { name: 'New file' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not create the file',
    );
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe('/projects/project-1');
    expect(editorScreen).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New file' })).toBeTruthy();
  });

  it('passes the exact Project placement to .fig and web imports, and opens each at once', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    const figDispose = vi.fn();
    const webDispose = vi.fn();
    mocks.importFigFile.mockResolvedValue({
      workspaceId: 'fig-workspace',
      warnings: [],
      dispose: figDispose,
    });
    mocks.importWebPage.mockResolvedValue({
      workspaceId: 'web-workspace',
      warnings: [],
      dispose: webDispose,
    });
    renderProject(fake.catalog);

    await findImporter('Import .fig');
    await uploadFig();
    expect(hostPickFiles).toHaveBeenCalledWith({
      selection: 'single',
      filters: [{ label: 'Figma', extensions: ['fig'] }],
    });
    await waitFor(() =>
      expect(mocks.importFigFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Launch.fig' }),
        expect.objectContaining({
          catalog: fake.catalog,
          location: projectLocation,
          assertCurrent: expect.any(Function),
        }),
      ),
    );
    // No warnings step: the file opens while its content is written in.
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/fig-workspace'),
    );
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(figDispose).not.toHaveBeenCalled();

    window.history.back();
    await waitFor(() =>
      expect(window.location.pathname).toBe('/projects/project-1'),
    );
    await user.click(await findImporter('Import from web'));
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(mocks.importWebPage).toHaveBeenCalledWith(
        'crystal.dev',
        expect.objectContaining({
          catalog: fake.catalog,
          location: projectLocation,
          assertCurrent: expect.any(Function),
        }),
      ),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/web-workspace'),
    );
    expect(webDispose).not.toHaveBeenCalled();
  });

  it('imports a .crystal from the button and from a drop, opening the file at once', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [project()]);
    const dispose = vi.fn();
    mocks.importCrystalFile.mockResolvedValue({
      workspaceId: 'crystal-workspace',
      warnings: [],
      dispose,
    });
    renderProject(fake.catalog);

    const file = new File([new Uint8Array([80, 75])], 'Launch.crystal', {
      type: 'application/zip',
    });
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: file.name,
          size: file.size,
          mediaType: file.type,
          toFile: async () => file,
        },
      ],
    });
    await user.click(await findImporter('Import .crystal'));
    expect(hostPickFiles).toHaveBeenCalledWith({
      selection: 'single',
      filters: [{ label: 'Crystal', extensions: ['crystal'] }],
    });
    await waitFor(() =>
      expect(mocks.importCrystalFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Launch.crystal' }),
        expect.objectContaining({
          catalog: fake.catalog,
          location: projectLocation,
          assertCurrent: expect.any(Function),
          beforeRegister: expect.any(Function),
        }),
      ),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/crystal-workspace'),
    );
    expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull();
    expect(dispose).not.toHaveBeenCalled();

    // drop: a png and a crystal together import only the crystal, and never
    // open the picker
    cleanup();
    mocks.importCrystalFile.mockClear();
    hostPickFiles.mockClear();
    renderProject(fake.catalog);
    const zone = await screen.findByRole('region', {
      name: 'Launch file collection',
    });
    await findImporter('Import .crystal');
    const dropped = [
      new File([], 'a.png', { type: 'image/png' }),
      new File([new Uint8Array([80, 75])], 'Drop.crystal'),
    ];
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'] } });
    expect(zone.getAttribute('data-drop-active')).toBe('true');
    fireEvent.drop(zone, {
      dataTransfer: { files: dropped, types: ['Files'] },
    });
    expect(zone.getAttribute('data-drop-active')).toBe('false');
    await waitFor(() =>
      expect(mocks.importCrystalFile).toHaveBeenCalledTimes(1),
    );
    expect(mocks.importCrystalFile.mock.calls[0]![0].name).toBe('Drop.crystal');
    expect(hostPickFiles).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/crystal-workspace'),
    );
  });

  it.each([
    ['Import .fig', 'Launch.fig'],
    ['Import .crystal', 'Launch.crystal'],
  ] as const)(
    'after %s picks a file the import menu shows nothing more',
    async (importer, name) => {
      const user = userEvent.setup();
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => [project()]);
      mocks.importFigFile.mockReturnValue(new Promise(() => {}));
      mocks.importCrystalFile.mockReturnValue(new Promise(() => {}));
      renderProject(fake.catalog);
      const file = new File([], name);
      hostPickFiles.mockResolvedValueOnce({
        status: 'selected',
        files: [{ name, size: 0, mediaType: '', toFile: async () => file }],
      });
      await user.click(await findImporter(importer));
      await waitFor(() =>
        expect(
          mocks.importFigFile.mock.calls.length +
            mocks.importCrystalFile.mock.calls.length,
        ).toBe(1),
      );
      const menu = screen.getByRole('dialog', { name: 'Import a file' });
      expect(
        within(menu)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Import .fig', 'Import .crystal', 'Import from web']);
      expect(getImporter(importer).hasAttribute('disabled')).toBe(false);
    },
  );

  it.each(['Import .fig', 'Import .crystal'] as const)(
    'a %s that fails after its file exists shows only the failure toast',
    async (importer) => {
      const user = userEvent.setup();
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => [project()]);
      const committed = new CommittedWorkspaceError(
        {
          runtime: {} as never,
          origin: {} as never,
          phase: 'completion',
        },
        new Error('navigation refused'),
      );
      mocks.importFigFile.mockRejectedValueOnce(committed);
      mocks.importCrystalFile.mockRejectedValueOnce(committed);
      renderProject(fake.catalog);
      const name = importer === 'Import .fig' ? 'Late.fig' : 'Late.crystal';
      const file = new File([], name);
      hostPickFiles.mockResolvedValueOnce({
        status: 'selected',
        files: [{ name, size: 0, mediaType: '', toFile: async () => file }],
      });
      await user.click(await findImporter(importer));
      await waitFor(() =>
        expect(getToastsSnapshot().at(-1)?.message).toBe('Import failed'),
      );
      expect(
        screen.queryByText('File created, but setup did not finish.'),
      ).toBeNull();
      expect(getImporter(importer).hasAttribute('disabled')).toBe(false);
    },
  );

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

    await user.click(await findImporter('Import from web'));
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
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
    // Only the project's own collection fails; the sidebar's Drafts count is
    // not part of what this page shows.
    let projectReads = 0;
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      if (query.kind !== 'project') return [];
      projectReads += 1;
      if (projectReads === 1) throw new Error('catalog unavailable');
      return [];
    });
    renderProject(fake.catalog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load Launch");
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No files yet')).toBeTruthy();
    expect(projectReads).toBe(2);
  });

  it.each([
    ['unknown', [project({ id: 'different-project' as ProjectId })]],
    ['trashed', [project({ trashedAt: 99 })]],
    [
      'other-team-result',
      [{ ...project(), teamId: 'another-team' } as Project],
    ],
  ])(
    'renders an accessible not-found state with a working dashboard back button for %s projects',
    async (_case, projects) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listProjects = vi.fn(async () => projects);
      renderProject(fake.catalog);

      const alert = await screen.findByRole('alert');
      screen.getByRole('region', {
        name: 'Project file collection',
      });
      expect(
        within(alert).getByRole('heading', {
          // Level 1: the titlebar carries no route title, so the not-found
          // state is the page's own title.
          level: 1,
          name: 'Project not found',
        }),
      ).toBeTruthy();
      expect(
        vi
          .mocked(fake.catalog.listWorkspaces)
          .mock.calls.filter(([query]) => query.kind === 'project'),
      ).toHaveLength(0);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
      await waitFor(() => expect(window.location.pathname).toBe('/'));
    },
  );
});

it('V2 hosted Project exposes Create and all existing import formats under its actual parent scope', async () => {
  const auth = signedInProductAuth();
  const fixture = hostedCreatedWorkspaceFixture(auth.session, projectLocation);
  const fake = createFakeWorkspaceCatalog();
  const local = createTestProductServices();
  window.history.replaceState(null, '', `/projects/${projectId}`);
  const view = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          ...local,
          auth,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => fake.catalog,
            getHostedRuntime: () => fixture.runtime,
          },
        },
      })}
    />,
  );
  try {
    await screen.findByRole('heading', { name: 'Hosted project' });
    expect(
      await screen.findByRole('button', { name: 'New file' }),
    ).toBeTruthy();
    expect(await findImporter('Import .fig')).toBeTruthy();
    expect(await findImporter('Import .crystal')).toBeTruthy();
    expect(await findImporter('Import from web')).toBeTruthy();
  } finally {
    view.unmount();
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it.each(['retired scope', 'revoked creation', 'unmounted'] as const)(
  'hosted picker retains original parent and cannot create after %s',
  async (reason) => {
    const auth = signedInProductAuth();
    const fixture = hostedCreatedWorkspaceFixture(
      auth.session,
      projectLocation,
    );
    const fake = createFakeWorkspaceCatalog();
    const local = createTestProductServices();
    const picked = deferred<Awaited<ReturnType<typeof hostPickFiles>>>();
    hostPickFiles.mockImplementationOnce(() => picked.promise);
    window.history.replaceState(null, '', `/projects/${projectId}`);
    const view = render(
      <ProductApp
        composition={createTestProductComposition({
          screens: { editor: editorScreen },
          services: {
            ...local,
            auth,
            workspaceCatalog: {
              ...local.workspaceCatalog,
              createWorkspaceCatalog: async () => fake.catalog,
              getHostedRuntime: () => fixture.runtime,
            },
          },
        })}
      />,
    );
    try {
      await userEvent.click(await findImporter('Import .fig'));
      await waitFor(() => expect(hostPickFiles).toHaveBeenCalledTimes(1));
      if (reason === 'retired scope') fixture.runtime.scope.destroy();
      if (reason === 'unmounted') view.unmount();
      if (reason === 'revoked creation') {
        fixture.setParentCreationAllowed(false);
        const notify = vi.mocked(fake.catalog.subscribe).mock.calls[0]?.[0];
        if (!notify)
          throw new Error(
            'Actual catalog invalidation subscription must exist',
          );
        notify();
        await waitFor(() => expect(queryImporter('Import .fig')).toBeNull());
      }
      const file = new File([], 'Late.fig');
      await act(async () => {
        picked.resolve({
          status: 'selected',
          files: [
            {
              name: file.name,
              size: file.size,
              mediaType: file.type,
              toFile: async () => file,
            },
          ],
        });
        await picked.promise;
      });
      expect(mocks.importFigFile).not.toHaveBeenCalled();
      expect(
        fixture.requests.filter(
          (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
        ),
      ).toHaveLength(0);
      expect(window.location.pathname).toBe(`/projects/${projectId}`);
    } finally {
      view.unmount();
      fixture.destroy();
      vi.unstubAllGlobals();
    }
  },
);

it('a committed hosted import never repeats automatically and shows only the failure toast', async () => {
  const auth = signedInProductAuth();
  const fixture = hostedCreatedWorkspaceFixture(auth.session, projectLocation);
  const fake = createFakeWorkspaceCatalog();
  const local = createTestProductServices();
  const id = 'committed-import-' + crypto.randomUUID();
  fixture.expectCreate(id);
  await fixture.runtime.api.catalog.workspaces.create({
    id,
    name: 'Committed',
    location: { kind: 'project', projectId },
    idempotencyKey: id,
  });
  const committed = new CommittedWorkspaceError(
    {
      runtime: fixture.runtime,
      origin: fixture.runtime.links.capture({ kind: 'workspace', id }),
      phase: 'population',
    },
    new Error('Controlled conversion failure after creation'),
  );
  mocks.importFigFile.mockRejectedValueOnce(committed);
  window.history.replaceState(null, '', `/projects/${projectId}`);
  const view = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          ...local,
          auth,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            mutationOptions: { networkMode: 'always', retry: 3 },
            createWorkspaceCatalog: async () => fake.catalog,
            getHostedRuntime: () => fixture.runtime,
          },
        },
      })}
    />,
  );
  try {
    await findImporter('Import .fig');
    await uploadFig('Committed.fig');
    await waitFor(() =>
      expect(getToastsSnapshot().at(-1)?.message).toBe('Import failed'),
    );
    expect(
      screen.queryByText('File created, but setup did not finish.'),
    ).toBeNull();
    expect(mocks.importFigFile).toHaveBeenCalledOnce();
    expect(getImporter('Import .fig').hasAttribute('disabled')).toBe(false);
    expect(
      fixture.requests.filter(
        (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
      ),
    ).toHaveLength(1);
    const options = mocks.importFigFile.mock.calls[0]?.[1];
    expect(options.hosted.runtime.scope).toBe(fixture.runtime.scope);
    expect(options.hosted.origin.resource).toEqual({
      kind: 'project',
      id: projectId,
    });
    expect(options.assertCurrent).toEqual(expect.any(Function));
    expect(window.location.pathname).toBe(`/projects/${projectId}`);
  } finally {
    view.unmount();
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it('all hosted project import triggers pause while actual parent authority refetch is unresolved', async () => {
  const auth = signedInProductAuth();
  const fixture = hostedCreatedWorkspaceFixture(auth.session, projectLocation);
  const fake = createFakeWorkspaceCatalog();
  const local = createTestProductServices();
  const held = deferred<void>();
  window.history.replaceState(null, '', `/projects/${projectId}`);
  const view = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          ...local,
          auth,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => fake.catalog,
            getHostedRuntime: () => fixture.runtime,
          },
        },
      })}
    />,
  );
  try {
    await findImporter('Import .fig');
    fixture.waitForParentRead(() => held.promise);
    const notify = vi.mocked(fake.catalog.subscribe).mock.calls[0]?.[0];
    if (!notify)
      throw new Error('Actual catalog invalidation subscription must exist');
    notify();
    await waitFor(() =>
      expect(getImporter('Import .fig').hasAttribute('disabled')).toBe(true),
    );
    expect(getImporter('Import .crystal').hasAttribute('disabled')).toBe(true);
    expect(getImporter('Import from web').hasAttribute('disabled')).toBe(true);
  } finally {
    held.resolve();
    view.unmount();
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

function reviewHostedImport(format: 'fig' | 'penpot' | 'web') {
  const auth = signedInProductAuth();
  const server = hostedCreatedWorkspaceFixture(auth.session, projectLocation);
  const fake = createFakeWorkspaceCatalog();
  const local = createTestProductServices();
  const id = `review-${format}-${crypto.randomUUID()}`;
  server.expectCreate(id);
  const importMock =
    format === 'fig'
      ? mocks.importFigFile
      : format === 'penpot'
        ? mocks.importPenpotFile
        : mocks.importWebPage;
  window.history.replaceState(null, '', `/projects/${projectId}`);
  const view = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          ...local,
          auth,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            mutationOptions: { networkMode: 'always', retry: 3 },
            createWorkspaceCatalog: async () => fake.catalog,
            getHostedRuntime: () => server.runtime,
          },
        },
      })}
    />,
  );
  const trigger = format === 'web' ? 'Import from web' : `Import .${format}`;
  let triggerNode: HTMLElement | undefined;
  const start = async () => {
    triggerNode = await findImporter(trigger);
    await userEvent.click(triggerNode);
    if (format === 'web') {
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Website URL' }),
        'https://example.com',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    }
  };
  const pick = () => {
    if (format !== 'web') {
      const file = new File([], `Review.${format}`);
      hostPickFiles.mockResolvedValueOnce({
        status: 'selected',
        files: [
          {
            name: file.name,
            size: file.size,
            mediaType: file.type,
            toFile: async () => file,
          },
        ],
      });
    }
  };
  const refetch = (held: ReturnType<typeof deferred<void>>) => {
    server.waitForParentRead(() => held.promise);
    const notify = vi.mocked(fake.catalog.subscribe).mock.calls[0]?.[0];
    if (!notify) throw new Error('Actual catalog subscription must exist');
    notify();
  };
  const stop = () => {
    view.unmount();
    server.destroy();
    vi.unstubAllGlobals();
  };
  return {
    server,
    fake,
    id,
    importMock,
    trigger,
    get triggerNode() {
      if (!triggerNode) throw new Error('Actual trigger must have started');
      return triggerNode;
    },
    start,
    pick,
    refetch,
    stop,
  };
}

it.each(['fig'] as const)(
  'review: %s retains actual committed metadata response during temporary parent refetch without a second create',
  async (format) => {
    const h = reviewHostedImport(format);
    const metadata = deferred<void>();
    const parent = deferred<void>();
    const settled = deferred<void>();
    h.server.waitForCreateResponse(() => metadata.promise);
    h.importMock.mockImplementationOnce(
      async (_file: File, options: RegisterImportedWorkspaceOptions) => {
        try {
          const result = await registerImportedWorkspace({
            ...options,
            workspaceName: 'Review',
            generateId: () => h.id,
            populate: async () => {
              throw new Error('Controlled post-creation failure');
            },
          });
          return { ...result, warnings: [] };
        } finally {
          settled.resolve();
        }
      },
    );
    try {
      h.pick();
      await h.start();
      await waitFor(() =>
        expect(
          h.server.requests.filter((r) =>
            new URL(r.url).pathname.endsWith('/workspaces/create'),
          ),
        ).toHaveLength(1),
      );
      h.refetch(parent);
      await waitFor(() =>
        expect(
          h.server.requests.filter((r) =>
            new URL(r.url).pathname.endsWith('/projects/get'),
          ),
        ).toHaveLength(2),
      );
      await waitFor(() =>
        expect(
          screen
            .getByRole('button', { name: 'New file' })
            .hasAttribute('disabled'),
        ).toBe(true),
      );
      expect(h.triggerNode.hasAttribute('disabled')).toBe(true);
      await act(async () => {
        metadata.resolve();
        await settled.promise;
      });
      await act(async () => parent.resolve());
      await waitFor(() =>
        expect(getToastsSnapshot().at(-1)?.message).toBe('Import failed'),
      );
      expect(
        screen.queryByText('File created, but setup did not finish.'),
      ).toBeNull();
      expect(h.importMock).toHaveBeenCalledOnce();
      expect(
        h.server.requests.filter((r) =>
          new URL(r.url).pathname.endsWith('/workspaces/create'),
        ),
      ).toHaveLength(1);
    } finally {
      metadata.resolve();
      parent.resolve();
      h.stop();
    }
  },
);

it('review: web committed close reopens recovery for the same exact child without another create', async () => {
  const h = reviewHostedImport('web');
  h.importMock.mockImplementationOnce(
    async (_target: string, options: RegisterImportedWorkspaceOptions) => {
      const result = await registerImportedWorkspace({
        ...options,
        workspaceName: 'Review',
        generateId: () => h.id,
        populate: async () => {
          throw new Error('Controlled post-creation failure');
        },
      });
      return { ...result, warnings: [] };
    },
  );
  try {
    await h.start();
    await screen.findByText('File created, but setup did not finish.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('dialog', { name: 'Import from website' }),
    ).toBeNull();
    // The press in the dialog closed the bar's Import menu; open it again.
    await userEvent.click(await findImporter(h.trigger));
    await screen.findByText('File created, but setup did not finish.');
    expect(screen.getByText(h.id)).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Open created file' }),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/editor/${h.id}`),
    );
    expect(h.importMock).toHaveBeenCalledOnce();
    expect(
      h.server.requests.filter((r) =>
        new URL(r.url).pathname.endsWith('/workspaces/create'),
      ),
    ).toHaveLength(1);
  } finally {
    h.stop();
  }
});

it.each(['web'] as const)(
  'review: %s warning acceptance pauses through actual parent refetch without disposing its successful handoff',
  async (format) => {
    const h = reviewHostedImport(format);
    const parent = deferred<void>();
    const dispose = vi.fn();
    h.importMock.mockImplementationOnce(
      async (_input: unknown, options: RegisterImportedWorkspaceOptions) => {
        const result = await registerImportedWorkspace({
          ...options,
          workspaceName: 'Review',
          generateId: () => h.id,
          populate: async () => undefined,
        });
        dispose.mockImplementation(result.dispose);
        return {
          ...result,
          dispose,
          warnings:
            format === 'web'
              ? ['Review warning']
              : [{ feature: 'Geometry', reason: 'Review warning' }],
        };
      },
    );
    try {
      h.pick();
      await h.start();
      await screen.findByRole('button', { name: 'Open file' });
      h.refetch(parent);
      await waitFor(() =>
        expect(
          screen
            .getByRole('button', { name: h.trigger, hidden: format === 'web' })
            .hasAttribute('disabled'),
        ).toBe(true),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Open file' }));
      expect(dispose).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe(`/projects/${projectId}`);
      await act(async () => parent.resolve());
      await waitFor(() =>
        expect(
          screen
            .getByRole('button', { name: 'Open file' })
            .hasAttribute('disabled'),
        ).toBe(false),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Open file' }));
      await waitFor(() =>
        expect(window.location.pathname).toBe(`/editor/${h.id}`),
      );
      expect(dispose).not.toHaveBeenCalled();
      expect(h.importMock).toHaveBeenCalledOnce();
      expect(
        h.server.requests.filter((r) =>
          new URL(r.url).pathname.endsWith('/workspaces/create'),
        ),
      ).toHaveLength(1);
    } finally {
      parent.resolve();
      h.stop();
    }
  },
);

it('review: fig opens its created file at once, also through a parent refetch', async () => {
  const h = reviewHostedImport('fig');
  const metadata = deferred<void>();
  const parent = deferred<void>();
  const dispose = vi.fn();
  h.server.waitForCreateResponse(() => metadata.promise);
  h.importMock.mockImplementationOnce(
    async (_input: unknown, options: RegisterImportedWorkspaceOptions) => {
      const result = await registerImportedWorkspace({
        ...options,
        workspaceName: 'Review',
        generateId: () => h.id,
        populate: async () => undefined,
      });
      dispose.mockImplementation(result.dispose);
      return { ...result, dispose, warnings: [] };
    },
  );
  try {
    h.pick();
    await h.start();
    await waitFor(() =>
      expect(
        h.server.requests.filter((r) =>
          new URL(r.url).pathname.endsWith('/workspaces/create'),
        ),
      ).toHaveLength(1),
    );
    h.refetch(parent);
    await act(async () => metadata.resolve());
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/editor/${h.id}`),
    );
    expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull();
    expect(dispose).not.toHaveBeenCalled();
    expect(h.importMock).toHaveBeenCalledOnce();
  } finally {
    metadata.resolve();
    parent.resolve();
    h.stop();
  }
});

it.each(['web'] as const)(
  'review: %s zero-warning success is held through parent refetch without early navigation or disposal',
  async (format) => {
    const h = reviewHostedImport(format);
    const metadata = deferred<void>();
    const parent = deferred<void>();
    const settled = deferred<void>();
    const dispose = vi.fn();
    h.server.waitForCreateResponse(() => metadata.promise);
    h.importMock.mockImplementationOnce(
      async (_input: unknown, options: RegisterImportedWorkspaceOptions) => {
        try {
          const result = await registerImportedWorkspace({
            ...options,
            workspaceName: 'Review',
            generateId: () => h.id,
            populate: async () => undefined,
          });
          dispose.mockImplementation(result.dispose);
          return { ...result, dispose, warnings: [] };
        } finally {
          settled.resolve();
        }
      },
    );
    try {
      h.pick();
      await h.start();
      await waitFor(() =>
        expect(
          h.server.requests.filter((r) =>
            new URL(r.url).pathname.endsWith('/workspaces/create'),
          ),
        ).toHaveLength(1),
      );
      h.refetch(parent);
      await waitFor(() =>
        expect(
          h.server.requests.filter((r) =>
            new URL(r.url).pathname.endsWith('/projects/get'),
          ),
        ).toHaveLength(2),
      );
      await waitFor(() =>
        expect(
          screen
            .getByRole('button', {
              name: 'New file',
              hidden: format === 'web',
            })
            .hasAttribute('disabled'),
        ).toBe(true),
      );
      await act(async () => {
        metadata.resolve();
        await settled.promise;
      });
      await screen.findByRole('button', { name: 'Open file' });
      expect(window.location.pathname).toBe(`/projects/${projectId}`);
      await userEvent.click(screen.getByRole('button', { name: 'Open file' }));
      expect(dispose).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe(`/projects/${projectId}`);
      await act(async () => parent.resolve());
      await waitFor(() =>
        expect(
          screen
            .getByRole('button', { name: 'Open file' })
            .hasAttribute('disabled'),
        ).toBe(false),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Open file' }));
      await waitFor(() =>
        expect(window.location.pathname).toBe(`/editor/${h.id}`),
      );
      expect(dispose).not.toHaveBeenCalled();
      expect(h.importMock).toHaveBeenCalledOnce();
    } finally {
      metadata.resolve();
      parent.resolve();
      h.stop();
    }
  },
);

it.each(['web'] as const)(
  'review: %s actual retired original owner cannot retain or publish a committed receipt',
  async (format) => {
    const h = reviewHostedImport(format);
    h.importMock.mockImplementationOnce(
      async (_input: unknown, options: RegisterImportedWorkspaceOptions) => {
        const result = await registerImportedWorkspace({
          ...options,
          workspaceName: 'Review',
          generateId: () => h.id,
          populate: async () => {
            throw new Error('Controlled post-creation failure');
          },
        });
        return { ...result, warnings: [] };
      },
    );
    try {
      h.pick();
      await h.start();
      await screen.findByText('File created, but setup did not finish.');
      expect(screen.getByText(h.id)).toBeTruthy();
      await act(async () => h.server.runtime.scope.destroy());
      expect(
        screen.queryByText('File created, but setup did not finish.'),
      ).toBeNull();
      expect(screen.queryByText(h.id)).toBeNull();
      expect(
        h.server.requests.filter((r) =>
          new URL(r.url).pathname.endsWith('/workspaces/create'),
        ),
      ).toHaveLength(1);
    } finally {
      h.stop();
    }
  },
);
