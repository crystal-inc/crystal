import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openWorkspaceDoc: vi.fn(),
  buildScenario: vi.fn(),
  getCurrentTeam: vi.fn(),
  listWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    navigate: mocks.navigate,
    route: { screen: 'agent' },
  }),
}));

vi.mock('@/features/workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({
    catalog: {
      getCurrentTeam: mocks.getCurrentTeam,
      listWorkspaces: mocks.listWorkspaces,
      createWorkspace: mocks.createWorkspace,
    },
    identity: { userId: 'e2e-user' },
  }),
}));

vi.mock('@repo/workspace', () => ({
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
      variables: () => typeof doc.variables;
    }) => void | Promise<void>,
  ) =>
    doc.atomic(label, () =>
      action({
        scene: () => doc.sceneGraph,
        variables: () => doc.variables,
      }),
    ),
}));

vi.mock('@/features/e2e-fixtures/scenarioCatalog', () => ({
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

let deleteModes: DeleteMode[] = [];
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
  const variables = {
    getSets: vi.fn(() => new Map()),
    removeSet: vi.fn(),
  };
  return {
    sceneGraph,
    variables,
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
    deleteModes = [];
    deleteRequests = [];
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.getCurrentTeam.mockResolvedValue({
      id: 'e2e-team',
      name: 'E2E',
    });
    mocks.listWorkspaces.mockResolvedValue([]);
    mocks.createWorkspace.mockResolvedValue({});
    vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
      const request = createDeleteRequest(deleteModes.shift() ?? 'success');
      deleteRequests.push(request);
      return request;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('single-flights repeated activation through one reset, seed, catalog registration, and navigation', async () => {
    const scenarioDoc = makeDoc();
    mocks.openWorkspaceDoc.mockResolvedValueOnce(scenarioDoc);
    deleteModes.push('manual');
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
    deleteModes.push('manual');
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
    deleteModes.push('manual', 'manual');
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
