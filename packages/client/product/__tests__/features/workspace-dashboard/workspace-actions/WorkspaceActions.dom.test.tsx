import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { env } from '@/env';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import '../../onboarding/_existingAccountRpc';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import {
  WorkspaceDoc,
  workspaceDbName,
  type MoveWorkspaceInput,
  type Project,
  type ProjectId,
  type RenameWorkspaceInput,
  type TeamId,
  type WorkspaceCatalog,
  type WorkspaceId,
  type WorkspaceQuery,
  type WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { fakeTeamId, fakeUserId } from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { save } from '../../../_setup/clientHost';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

// A spy over the REAL export: the card's call is observable, and a case can
// still stub one outcome with `mockRejectedValueOnce`. The implementation is
// given at creation, so `vi.restoreAllMocks()` restores it rather than
// stripping it.
const mocks = vi.hoisted(() => ({
  exportCrystalWorkspace: undefined as unknown as Mock<
    typeof import('@/features/crystal-file/exportCrystal').exportCrystalWorkspace
  >,
}));

vi.mock('@/features/crystal-file/exportCrystal', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/crystal-file/exportCrystal')
    >();
  mocks.exportCrystalWorkspace = vi.fn(actual.exportCrystalWorkspace);
  return { ...actual, exportCrystalWorkspace: mocks.exportCrystalWorkspace };
});

const launchId = 'launch-project' as ProjectId;
const archiveId = 'archive-project' as ProjectId;
const otherTeamId = 'other-team' as TeamId;

function project(
  id: ProjectId,
  name: string,
  options: { teamId?: TeamId; trashedAt?: number | null } = {},
): Project {
  return {
    id,
    teamId: options.teamId ?? fakeTeamId,
    name,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: options.trashedAt ?? null,
  };
}

function workspace(
  id: string,
  name: string,
  location: WorkspaceSummary['location'],
): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location,
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
    lastOpenedAt: 20,
  };
}

function createStatefulCatalog(options: {
  projects?: Project[];
  workspaces: WorkspaceSummary[];
}) {
  const projects = options.projects ?? [
    project(launchId, 'Launch'),
    project(archiveId, 'Archive'),
    project('trashed-project' as ProjectId, 'Trashed', { trashedAt: 10 }),
    project('foreign-project' as ProjectId, 'Foreign', {
      teamId: otherTeamId,
    }),
  ];
  const workspaces = options.workspaces;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const matching = (query: WorkspaceQuery) =>
    workspaces
      .filter((item) => {
        if (
          item.trashedAt !== null ||
          item.location.kind !== 'project' ||
          !('teamId' in query) ||
          item.location.teamId !== query.teamId
        ) {
          return false;
        }
        if (query.kind === 'recent') return item.lastOpenedAt !== null;
        return (
          query.kind === 'project' &&
          item.location.projectId === query.projectId
        );
      })
      .map((item) => ({ ...item, location: { ...item.location } }));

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
    listTeams: vi.fn(async () => []),
    setCurrentTeam: vi.fn(async () => undefined),
    getWorkspace: vi.fn(async () => null),
    getLocalIdentity: vi.fn(async () => ({ userId: fakeUserId })),
    getCurrentTeam: vi.fn(async () => ({
      id: fakeTeamId,
      name: 'Default',
      createdBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
    })),
    listProjects: vi.fn(async (teamId) =>
      projects.filter((item) => item.teamId === teamId),
    ),
    listWorkspaces: vi.fn(async (query) => matching(query)),
    createProject: vi.fn(),
    createWorkspace: vi.fn(),
    renameWorkspace: vi.fn(async (input: RenameWorkspaceInput) => {
      const index = workspaces.findIndex(({ id }) => id === input.id);
      const item = workspaces[index];
      if (!item) throw new Error('Workspace not found');
      workspaces[index] = {
        ...item,
        name: input.name,
        updatedAt: input.at,
        updatedBy: input.actorId,
      };
      emit();
    }),
    moveWorkspace: vi.fn(async (input: MoveWorkspaceInput) => {
      const index = workspaces.findIndex(({ id }) => id === input.id);
      const item = workspaces[index];
      if (!item) throw new Error('Workspace not found');
      workspaces[index] = {
        ...item,
        location: input.location,
        updatedAt: input.at,
        updatedBy: input.actorId,
      };
      emit();
    }),
    trashWorkspace: vi.fn(async (id, actorId, at) => {
      const index = workspaces.findIndex(
        (workspaceItem) => workspaceItem.id === id,
      );
      const item = workspaces[index];
      if (!item) throw new Error('Workspace not found');
      workspaces[index] = {
        ...item,
        trashedAt: at,
        updatedAt: at,
        updatedBy: actorId,
      };
      emit();
    }),
    recordVisit: vi.fn(),
    subscribe: vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    destroy: vi.fn(async () => undefined),
  };
  return { catalog, projects, workspaces };
}

function renderRoute(
  path: '/' | '/projects/launch-project',
  catalog: WorkspaceCatalog,
) {
  window.history.replaceState(null, '', path);
  const localServices = createTestProductServices();
  const auth = signedInProductAuth();
  const documents = createWorkspaceDocumentService({
    session: auth.session,
    apiUrl: env.VITE_API_URL,
    captureHosted: () => ({
      endpoint: 'wss://fixture.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2'],
      readAccess: async () => ({ kind: 'legacy-realtime' }),
      assertCanExport: async () => {},
      createClient: (options) => ({
        start: async () => {
          options.onRoomAccess?.('editor');
          options.head.publishApplied({
            generation: 1,
            serverSequence: 0,
            stateHash: `sha256:${'a'.repeat(64)}`,
          });
        },
        retryConnection: async () => {},
        dispose: async () => {},
      }),
    }),
  });
  return render(
    <>
      <Toaster />
      <ProductApp
        composition={createTestProductComposition({
          screens: { editor: editorScreen },
          services: {
            auth,
            documents,
            agent: localServices.agent,
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
            workspacePreview: localServices.workspacePreview,
          },
        })}
      />
    </>,
  );
}

async function openOverflow(name: string) {
  await userEvent.click(
    await screen.findByRole('button', { name: `Actions for ${name}` }),
  );
  return screen.findByRole('menu');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

const openedWorkspaceIds = new Set<string>();

/** Opens a workspace once on this device, so it holds a local copy to export. */
async function openOnce(workspaceId: string, workspaceName: string) {
  openedWorkspaceIds.add(workspaceId);
  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName });
  await doc.destroy();
}

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

afterEach(async () => {
  for (const id of openedWorkspaceIds) {
    await deleteDatabase(workspaceDbName(id));
  }
  openedWorkspaceIds.clear();
});

afterEach(() => {
  cleanup();
  clearAllToasts();
  onlineManager.setOnline(true);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: true,
  });
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  mocks.exportCrystalWorkspace.mockClear();
  save.mockClear();
});

describe('workspace collection actions', () => {
  it('offers the same keyboard-reachable actions from overflow and the card context menu without opening the card', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('launch-brief', 'Launch brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/', state.catalog);

    const cardLink = await screen.findByRole(
      'link',
      {
        name: 'Open Launch brief, Project file',
      },
      { timeout: 5_000 },
    );
    const overflow = await screen.findByRole(
      'button',
      {
        name: 'Actions for Launch brief',
      },
      { timeout: 5_000 },
    );
    overflow.focus();
    expect(document.activeElement).toBe(overflow);
    await user.keyboard('{Enter}');

    let menu = await screen.findByRole('menu');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(menu).getByRole('menuitem', { name: 'Rename' }),
      ),
    );
    const overflowActions = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(overflowActions).toEqual([
      'Rename',
      'Move…',
      'Show in project',
      'Export .crystal',
      'Move to trash',
    ]);
    expect(window.location.pathname).toBe('/');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(overflow);
    await user.keyboard(' ');
    menu = await screen.findByRole('menu');
    const renameItem = within(menu).getByRole('menuitem', {
      name: 'Rename',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(renameItem);
      expect(renameItem.tabIndex).toBe(0);
    });
    await user.keyboard('{Enter}');
    const renameDialog = await screen.findByRole('dialog', {
      name: 'Rename file',
    });
    await user.click(
      within(renameDialog).getByRole('button', { name: 'Cancel' }),
    );

    fireEvent.contextMenu(cardLink, { clientX: 40, clientY: 30 });
    menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(overflowActions);
    expect(window.location.pathname).toBe('/');
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('answers a right click on the overflow button with the app menu rather than the browser one', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('launch-brief', 'Launch brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/', state.catalog);

    const overflow = await screen.findByRole(
      'button',
      { name: 'Actions for Launch brief' },
      { timeout: 5_000 },
    );

    // The whole gesture, not a lone `fireEvent.contextMenu`. A right click also
    // dispatches pointerdown / mousedown / auxclick at the button, and it is
    // those — not `contextmenu` — that could reach the button's own open/close
    // handler and shut the menu again on the way in.
    await user.pointer({ keys: '[MouseRight]', target: overflow });

    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Rename',
      'Move…',
      'Show in project',
      'Export .crystal',
      'Move to trash',
    ]);
    // The button sits OUTSIDE the card's own context-menu trigger in the DOM,
    // so this gesture belongs to one menu and reaches no other.
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(window.location.pathname).toBe('/');

    // And a second right click cannot shut what the first opened. This is the
    // half the opening gesture alone cannot prove: with the menu already open,
    // one stray `click` reaching the button would toggle it closed.
    await user.pointer({ keys: '[MouseRight]', target: overflow });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });

  it('preselects and trims a rename, rejects blank names, permits duplicate names, and stays on the current route', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('first', 'First workspace', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
        workspace('second', 'Existing name', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('First workspace');
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'File name',
    });
    expect(input.value).toBe('First workspace');
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('First workspace'.length);

    await user.clear(input);
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const validationAlert = await screen.findByRole('alert');
    expect(validationAlert.textContent).toContain('File name is required.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(validationAlert.id);
    expect(state.catalog.renameWorkspace).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '  Existing name  ');
    onlineManager.setOnline(false);
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() =>
      expect(state.catalog.renameWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'first',
          name: 'Existing name',
          actorId: fakeUserId,
        }),
      ),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole('link', {
          name: 'Open Existing name, Project file',
        }),
      ).toHaveLength(2),
    );
    expect(screen.queryByRole('dialog', { name: 'Rename file' })).toBeNull();
    expect(window.location.pathname).toBe('/projects/launch-project');
  });

  it('exports the workspace from the card menu and stays quiet when the save is cancelled', async () => {
    const user = userEvent.setup();
    await openOnce('launch-brief', 'Launch brief');
    save.mockResolvedValueOnce('cancelled');
    const state = createStatefulCatalog({
      workspaces: [
        workspace('launch-brief', 'Launch brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    const menu = await openOverflow('Launch brief');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Rename', 'Move…', 'Export .crystal', 'Move to trash']);
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Export .crystal' }),
    );

    await waitFor(() =>
      expect(mocks.exportCrystalWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'launch-brief',
          origin: expect.objectContaining({
            kind: 'hosted',
            accountId: 'test-user',
          }),
        }),
        'Launch brief',
        expect.objectContaining({ open: expect.any(Function) }),
      ),
    );
    // The real export ran to the host's save dialog, which the user dismissed.
    await expect(
      mocks.exportCrystalWorkspace.mock.results[0]?.value,
    ).resolves.toBe('cancelled');
    expect(save).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'Launch brief.crystal',
      'application/zip',
    );
    // Not one toast was raised — the store, not just what is painted. The one
    // app-corner notice is this fixture's unreachable model catalogue (5e2fb1d13),
    // raised by the dashboard whatever the export does.
    expect(
      getToastsSnapshot().filter((toast) => toast.id !== 'agent-models:error'),
    ).toEqual([]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(window.location.pathname).toBe('/projects/launch-project');
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('reports an unavailable export origin without saving or navigating', async () => {
    mocks.exportCrystalWorkspace.mockRejectedValueOnce(
      new Error('Origin unavailable'),
    );
    const user = userEvent.setup();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    openedWorkspaceIds.add('remote-brief');
    const state = createStatefulCatalog({
      workspaces: [
        workspace('remote-brief', 'Remote brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Remote brief');
    await user.click(screen.getByRole('menuitem', { name: 'Export .crystal' }));

    const toast = await screen.findByText(
      "Couldn't export workspace. Try again.",
    );
    expect(toast.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );
    expect(save).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(
      '.crystal export error:',
      expect.anything(),
    );
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('reports an export that throws before reaching the save dialog', async () => {
    const user = userEvent.setup();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.exportCrystalWorkspace.mockRejectedValueOnce(new Error('No pool'));
    const state = createStatefulCatalog({
      workspaces: [
        workspace('launch-brief', 'Launch brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Launch brief');
    await user.click(screen.getByRole('menuitem', { name: 'Export .crystal' }));

    const toast = await screen.findByText(
      "Couldn't export workspace. Try again.",
    );
    expect(toast.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );
    expect(getToastsSnapshot().at(-1)?.severity).toBe('error');
    expect(logged).toHaveBeenCalledWith(
      '.crystal export error:',
      expect.any(Error),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('associates a failed rename mutation with the invalid input and does not retry it', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('failed-rename', 'Original name', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    state.catalog.renameWorkspace = vi.fn(async () => {
      throw new Error('Nope');
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Original name');
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', {
      name: 'File name',
    });
    await user.clear(input);
    await user.type(input, 'Changed name');
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    const mutationAlert = await screen.findByRole('alert');
    expect(mutationAlert.textContent).toContain(
      "Couldn't rename file. Try again.",
    );
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(mutationAlert.id);
    expect(state.catalog.renameWorkspace).toHaveBeenCalledOnce();
  });

  it('keeps a rename dialog mounted and non-dismissible until its mutation settles', async () => {
    const user = userEvent.setup();
    const pending = deferred<void>();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('slow-rename', 'Slow rename', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    state.catalog.renameWorkspace = vi.fn(() => pending.promise);
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Slow rename');
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', {
      name: 'File name',
    });
    await user.clear(input);
    await user.type(input, 'Settled name');
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    const dialog = screen.getByRole('dialog', { name: 'Rename file' });
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Close',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Rename file' })).toBeTruthy();

    pending.resolve();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Rename file' })).toBeNull(),
    );
  });

  it('keeps a move dialog mounted and non-dismissible until its mutation settles', async () => {
    const user = userEvent.setup();
    const pending = deferred<void>();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('slow-move', 'Slow move', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    state.catalog.moveWorkspace = vi.fn(() => pending.promise);
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Slow move');
    await user.click(screen.getByRole('menuitem', { name: 'Move…' }));
    await user.click(
      await screen.findByRole('radio', { name: 'Archive, Project' }),
    );
    await user.click(screen.getByRole('button', { name: 'Move' }));

    const dialog = screen.getByRole('dialog', { name: 'Move file' });
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Close',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Move file' })).toBeTruthy();

    pending.resolve();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Move file' })).toBeNull(),
    );
  });

  it('lists only valid alternative destinations and moves a workspace into another Project', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('launch-brief', 'Launch brief', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Launch brief');
    await user.click(screen.getByRole('menuitem', { name: 'Move…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Move file',
    });
    expect(
      within(dialog).getByRole('radio', { name: 'Archive, Project' }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole('radio', { name: 'Launch, Project' }),
    ).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: /Trashed/ })).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: /Foreign/ })).toBeNull();

    await user.click(
      within(dialog).getByRole('radio', { name: 'Archive, Project' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() =>
      expect(state.catalog.moveWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'launch-brief',
          actorId: fakeUserId,
          location: {
            kind: 'project',
            teamId: fakeTeamId,
            projectId: archiveId,
          },
        }),
      ),
    );
    expect(
      await screen.findByRole('heading', { name: 'No files yet' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('link', {
        name: 'Open Launch brief, Project file',
      }),
    ).toBeNull();
  });

  it('disables Move when no valid alternative destination exists', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      // The route's own project and nothing else, so Move has nowhere to go.
      projects: [project(launchId, 'Launch')],
      workspaces: [
        workspace('only-here', 'Only here', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Only here');
    await user.click(screen.getByRole('menuitem', { name: 'Move…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Move file',
    });
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(
      within(dialog).getByText('No other destinations are available.'),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Move',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('distinguishes same-named Projects and moves by exact Project ID when names collide', async () => {
    const user = userEvent.setup();
    const sharedAlphaId = 'shared-alpha-project' as ProjectId;
    const sharedBetaId = 'shared-beta-project' as ProjectId;
    const state = createStatefulCatalog({
      projects: [
        project(launchId, 'Launch'),
        project(sharedAlphaId, 'Shared'),
        project(sharedBetaId, 'Shared'),
      ],
      workspaces: [
        workspace('ambiguous-workspace', 'Ambiguous workspace', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Ambiguous workspace');
    await user.click(screen.getByRole('menuitem', { name: 'Move…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Move file',
    });

    expect(within(dialog).getByText('Project · shared-a')).toBeTruthy();
    expect(within(dialog).getByText('Project · shared-b')).toBeTruthy();
    expect(
      within(dialog).getByRole('radio', {
        name: 'Shared, Project · shared-a',
      }),
    ).toBeTruthy();
    const sharedBeta = within(dialog).getByRole('radio', {
      name: 'Shared, Project · shared-b',
    });

    await user.click(sharedBeta);
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() =>
      expect(state.catalog.moveWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'ambiguous-workspace',
          location: {
            kind: 'project',
            teamId: fakeTeamId,
            projectId: sharedBetaId,
          },
        }),
      ),
    );
  });

  it('keeps a moved workspace in Recent with its updated location', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('visited-draft', 'Visited draft', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/', state.catalog);

    await openOverflow('Visited draft');
    await user.click(screen.getByRole('menuitem', { name: 'Move…' }));
    await user.click(
      await screen.findByRole('radio', { name: 'Archive, Project' }),
    );
    await user.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Move file' })).toBeNull(),
    );
    expect(
      await screen.findByRole('link', {
        name: 'Open Visited draft, Project file',
      }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });

  it('trashes through confirmation using only catalog metadata and shows the empty collection state', async () => {
    const user = userEvent.setup();
    const deleteDatabase = vi.spyOn(indexedDB, 'deleteDatabase');
    const state = createStatefulCatalog({
      workspaces: [
        workspace('throwaway', 'Throwaway', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/projects/launch-project', state.catalog);

    await openOverflow('Throwaway');
    await user.click(screen.getByRole('menuitem', { name: 'Move to trash' }));
    const confirmation = await screen.findByRole('dialog', {
      name: 'Move file to trash?',
    });
    expect(state.catalog.trashWorkspace).not.toHaveBeenCalled();
    await user.click(
      within(confirmation).getByRole('button', { name: 'Move to trash' }),
    );

    await waitFor(() =>
      expect(state.catalog.trashWorkspace).toHaveBeenCalledWith(
        'throwaway',
        fakeUserId,
        expect.any(Number),
      ),
    );
    expect(
      await screen.findByRole('heading', { name: 'No files yet' }),
    ).toBeTruthy();
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(state.catalog.destroy).not.toHaveBeenCalled();
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('offers Show in project on the dashboard and navigates to the typed Project route', async () => {
    const user = userEvent.setup();
    const state = createStatefulCatalog({
      workspaces: [
        workspace('project-workspace', 'Project file', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
        workspace('other-workspace', 'Other workspace', {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: launchId,
        }),
      ],
    });
    renderRoute('/', state.catalog);

    await openOverflow('Project file');
    await user.click(screen.getByRole('menuitem', { name: 'Show in project' }));

    expect(window.location.pathname).toBe('/projects/launch-project');
    expect(
      await screen.findByRole('region', {
        name: 'Launch file collection',
      }),
    ).toBeTruthy();
  });
});
