import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openWorkspaceDoc: vi.fn(),
  buildScenario: vi.fn(),
  getWorkspace: vi.fn(),
  getCurrentTeam: vi.fn(),
  listWorkspaces: vi.fn(),
  listProjects: vi.fn(),
  createProject: vi.fn(),
  createWorkspace: vi.fn(),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    navigate: mocks.navigate,
    route: { screen: 'dashboard' },
  }),
}));

vi.mock('@/features/workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({
    catalog: {
      getWorkspace: mocks.getWorkspace,
      getCurrentTeam: mocks.getCurrentTeam,
      listWorkspaces: mocks.listWorkspaces,
      listProjects: mocks.listProjects,
      createProject: mocks.createProject,
      createWorkspace: mocks.createWorkspace,
    },
    identity: { userId: 'e2e-user' },
  }),
}));

vi.mock('@repo/workspace', () => ({
  getLocalWorkspaceCatalogBinding: () => undefined,
  workspaceDbName: (workspaceId: string) => `workspace-${workspaceId}`,
  WorkspaceDoc: {
    open: (options: unknown) => mocks.openWorkspaceDoc(options),
  },
}));

vi.mock('@/features/editor/core/workspace/workspaceActions', () => ({
  runWorkspaceAction: async (
    doc: ReturnType<typeof makeDoc>,
    label: string,
    action: (mutation: {
      scene: () => typeof doc.sceneGraph;
      tokens: () => typeof doc.tokens;
    }) => void | Promise<void>,
  ) =>
    doc.atomic(label, () =>
      action({
        scene: () => doc.sceneGraph,
        tokens: () => doc.tokens,
      }),
    ),
}));

vi.mock('@/features/e2e-fixtures/scenarioCatalog', () => ({
  E2E_PROJECT: {
    id: 'e2e-project',
    name: 'E2E project',
  },
  E2E_WORKSPACE: {
    id: 'e2e-workspace',
    name: 'E2E workspace',
  },
  INITIAL_E2E_SCENARIO: {
    id: 'empty',
    pages: [{ key: 'main', name: 'Page 1' }],
    activePageKey: 'main',
    viewport: { x: 0, y: 0, scale: 1 },
    build: (...args: unknown[]) => mocks.buildScenario(...args),
  },
}));

let E2EWorkspaceLauncher: (typeof import('@/features/e2e-fixtures/E2EWorkspaceLauncher'))['E2EWorkspaceLauncher'];

type DeleteMode = 'success' | 'error' | 'manual';

interface ControlledDeleteRequest extends IDBOpenDBRequest {
  succeed: () => void;
  fail: () => void;
  block: () => void;
}

let deleteThemes: DeleteMode[] = [];
let deleteRequests: ControlledDeleteRequest[] = [];

function createDeleteRequest(mode: DeleteMode): ControlledDeleteRequest {
  const request = {
    error: new Error('delete failed'),
    onsuccess: null,
    onerror: null,
    onblocked: null,
    succeed() {
      request.onsuccess?.(new Event('success') as IDBVersionChangeEvent);
    },
    fail() {
      request.onerror?.(new Event('error'));
    },
    block() {
      request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent);
    },
  } as unknown as ControlledDeleteRequest;

  if (mode !== 'manual') {
    queueMicrotask(() =>
      mode === 'success' ? request.succeed() : request.fail(),
    );
  }
  return request;
}

function makeDoc(options?: { atomicError?: Error }) {
  const sceneGraph = {
    getRootIds: vi.fn(() => ['stale-root']),
    removeNode: vi.fn(),
    getAllNodes: vi.fn(() => new Map()),
  };
  const page = { id: 'page-1', name: 'Page 1', sceneGraph };
  // The reset clears the WHOLE Token domain, not just the Sets: a Theme
  // outliving its scenario keeps answering lookups the next one never asked.
  const tokens = {
    getSets: vi.fn(() => new Map()),
    removeSet: vi.fn(),
    getTokenThemes: vi.fn(() => new Map()),
    removeTokenTheme: vi.fn(),
    getTokenThemeGroups: vi.fn(() => new Map()),
    removeTokenThemeGroup: vi.fn(),
    getActiveTokenThemes: vi.fn(() => new Map()),
  };
  return {
    sceneGraph,
    tokens,
    tokenStore: tokens,
    getPages: vi.fn(() => [page]),
    getPage: vi.fn((id: string) => (id === page.id ? page : undefined)),
    addPage: vi.fn(),
    removePage: vi.fn(),
    renamePage: vi.fn(),
    reorderPages: vi.fn(),
    atomic: vi.fn(async (_label: string, mutation: () => void) => {
      if (options?.atomicError) throw options.atomicError;
      mutation();
    }),
    destroy: vi.fn(async () => {}),
  };
}

function renderLauncher() {
  render(<E2EWorkspaceLauncher />);
  return screen.getByRole('button', { name: 'Open E2E workspace' });
}

describe('E2EWorkspaceLauncher failure lifecycle', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ E2EWorkspaceLauncher } =
      await import('@/features/e2e-fixtures/E2EWorkspaceLauncher'));
    deleteThemes = [];
    deleteRequests = [];
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.getWorkspace.mockResolvedValue(null);
    mocks.getCurrentTeam.mockResolvedValue({
      id: 'e2e-team',
      name: 'E2E',
    });
    mocks.listWorkspaces.mockResolvedValue([]);
    mocks.listProjects.mockResolvedValue([]);
    mocks.createProject.mockResolvedValue(undefined);
    mocks.createWorkspace.mockResolvedValue({});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
      const request = createDeleteRequest(deleteThemes.shift() ?? 'success');
      deleteRequests.push(request);
      return request;
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('preserves storage when the existing metadata lookup fails', async () => {
    mocks.listWorkspaces.mockRejectedValueOnce(
      new Error('metadata unavailable'),
    );
    renderLauncher().click();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'metadata unavailable',
    );
    expect(deleteRequests).toHaveLength(0);
    expect(mocks.openWorkspaceDoc).not.toHaveBeenCalled();
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it.each(['existing', 'failed'] as const)(
    'does not compensate untouched storage when an unmounted metadata lookup settles as %s',
    async (outcome) => {
      let settleMetadata!: () => void;
      mocks.listWorkspaces.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            settleMetadata = () => {
              if (outcome === 'existing') resolve([{ id: 'e2e-workspace' }]);
              else reject(new Error('metadata unavailable after unmount'));
            };
          }),
      );
      const mounted = render(<E2EWorkspaceLauncher />);
      screen.getByRole('button', { name: 'Open E2E workspace' }).click();
      await waitFor(() => expect(mocks.listWorkspaces).toHaveBeenCalledOnce());
      mounted.unmount();
      render(<E2EWorkspaceLauncher />);
      const currentButton = screen.getByRole('button', {
        name: 'Open E2E workspace',
      });
      expect(currentButton).toHaveProperty('disabled', true);
      await act(async () => {
        settleMetadata();
      });
      await waitFor(() =>
        expect(currentButton).toHaveProperty('disabled', false),
      );
      expect(deleteRequests).toHaveLength(0);
      expect(mocks.openWorkspaceDoc).not.toHaveBeenCalled();
      expect(mocks.createWorkspace).not.toHaveBeenCalled();
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it.each(['draft', 'project', 'new-project'] as const)(
    'creates an absent %s fixture through accessible listings without probing its denied metadata ID',
    async (location) => {
      mocks.getWorkspace.mockRejectedValue(
        new Error('Resource access denied (403)'),
      );
      mocks.openWorkspaceDoc.mockResolvedValueOnce(makeDoc());
      if (location === 'draft') mocks.getCurrentTeam.mockResolvedValue(null);
      if (location === 'project')
        mocks.listProjects.mockResolvedValue([{ id: 'e2e-project' }]);
      renderLauncher().click();

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce());
      expect(mocks.getWorkspace).not.toHaveBeenCalled();
      expect(mocks.createWorkspace).toHaveBeenCalledOnce();
      expect(mocks.listWorkspaces).toHaveBeenNthCalledWith(1, {
        kind: 'drafts',
        userId: 'e2e-user',
      });
      if (location === 'project') {
        expect(mocks.listWorkspaces).toHaveBeenNthCalledWith(2, {
          kind: 'project',
          teamId: 'e2e-team',
          projectId: 'e2e-project',
        });
      } else {
        expect(mocks.listWorkspaces).toHaveBeenCalledOnce();
      }
      expect(mocks.createProject).toHaveBeenCalledTimes(
        location === 'new-project' ? 1 : 0,
      );
      expect(deleteRequests).toHaveLength(1);
      expect(mocks.buildScenario).toHaveBeenCalledOnce();
    },
  );

  it('opens an existing project fixture without reseeding its history', async () => {
    mocks.getWorkspace.mockRejectedValue(
      new Error('Resource access denied (403)'),
    );
    mocks.listProjects.mockResolvedValue([{ id: 'e2e-project' }]);
    mocks.listWorkspaces
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'e2e-workspace' }]);
    renderLauncher().click();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce());
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
    expect(deleteRequests).toHaveLength(0);
    expect(mocks.openWorkspaceDoc).not.toHaveBeenCalled();
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
  });

  it('single-flights repeated activation through one reset, seed, catalog registration, and navigation', async () => {
    const scenarioDoc = makeDoc();
    mocks.openWorkspaceDoc.mockResolvedValueOnce(scenarioDoc);
    deleteThemes.push('manual');
    const button = renderLauncher();

    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(deleteRequests).toHaveLength(1));
    expect(button).toHaveProperty('disabled', true);
    act(() => deleteRequests[0]!.succeed());

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(mocks.openWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(scenarioDoc.atomic).toHaveBeenCalledTimes(1);
    expect(mocks.buildScenario).toHaveBeenCalledTimes(1);
    expect(mocks.createWorkspace).toHaveBeenCalledTimes(1);
  });

  it('opens a personal draft fixture without requiring or creating a team', async () => {
    mocks.getCurrentTeam.mockResolvedValue(null);
    mocks.openWorkspaceDoc.mockResolvedValueOnce(makeDoc());
    renderLauncher().click();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(mocks.listProjects).not.toHaveBeenCalled();
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.listWorkspaces).toHaveBeenCalledWith({
      kind: 'drafts',
      userId: 'e2e-user',
    });
    expect(mocks.createWorkspace).toHaveBeenCalledWith({
      id: 'e2e-workspace',
      name: 'E2E workspace',
      location: { kind: 'draft', userId: 'e2e-user' },
      actorId: 'e2e-user',
      at: expect.any(Number),
    });
  });

  it('deletes an incompatible persisted fixture before opening the replacement document', async () => {
    const replacement = makeDoc();
    let deletionCompleted = false;
    vi.mocked(indexedDB.deleteDatabase).mockImplementationOnce(() => {
      const request = createDeleteRequest('manual');
      deleteRequests.push(request);
      queueMicrotask(() => {
        deletionCompleted = true;
        request.succeed();
      });
      return request;
    });
    mocks.openWorkspaceDoc.mockImplementation(async () => {
      expect(deletionCompleted).toBe(true);
      return replacement;
    });

    renderLauncher().click();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(mocks.openWorkspaceDoc).toHaveBeenCalledTimes(1);
  });

  it('treats blocked deletion as progress and continues after it succeeds', async () => {
    mocks.openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    deleteThemes.push('manual');
    renderLauncher().click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));

    act(() => deleteRequests[0]!.block());
    expect((await screen.findByRole('status')).textContent).toContain(
      'Waiting for E2E workspace database',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();

    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
  });

  it('does not let a remount inherit navigation from an unmounted owner', async () => {
    mocks.openWorkspaceDoc.mockImplementation(async () => makeDoc());
    deleteThemes.push('manual', 'manual');
    const firstMount = render(<E2EWorkspaceLauncher />);
    screen.getByRole('button', { name: 'Open E2E workspace' }).click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));

    firstMount.unmount();
    render(<E2EWorkspaceLauncher />);
    const remountedButton = screen.getByRole('button', {
      name: 'Open E2E workspace',
    });
    expect(remountedButton).toHaveProperty('disabled', true);

    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => expect(deleteRequests).toHaveLength(2));
    act(() => deleteRequests[1]!.succeed());
    await waitFor(() =>
      expect(remountedButton).toHaveProperty('disabled', false),
    );

    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
  });

  it('surfaces catalog failure and allows a clean retry', async () => {
    mocks.openWorkspaceDoc.mockImplementation(async () => makeDoc());
    mocks.getCurrentTeam
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValue({ id: 'e2e-team', name: 'E2E' });
    const button = renderLauncher();

    button.click();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'catalog unavailable',
    );
    expect(mocks.navigate).not.toHaveBeenCalled();

    await userEvent.setup().click(button);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
