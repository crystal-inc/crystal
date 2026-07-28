import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn();
const getCurrentTeam = vi.fn();
const listWorkspaces = vi.fn();
const createCatalogWorkspace = vi.fn();
const openWorkspaceDoc = vi.fn();
const buildFixture = vi.fn();

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    navigate,
    route: { screen: 'picker' },
  }),
}));

vi.mock('@/features/workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({
    catalog: {
      getCurrentTeam,
      listWorkspaces,
      createWorkspace: createCatalogWorkspace,
    },
    identity: { userId: 'local-user' },
  }),
}));

vi.mock('@repo/workspace', () => ({
  workspaceDbName: (workspaceId: string) => `workspace-${workspaceId}`,
  WorkspaceDoc: { open: (options: unknown) => openWorkspaceDoc(options) },
}));

vi.mock('@/features/editor/core/workspace/workspaceActions', () => ({
  runWorkspaceAction: async (
    doc: ReturnType<typeof makeDoc>,
    label: string,
    action: (mutation: {
      scene: () => typeof doc.sceneGraph;
    }) => void | Promise<void>,
  ) => doc.atomic(label, () => action({ scene: () => doc.sceneGraph })),
}));

vi.mock('@/features/e2e-fixtures/fixtureCatalog', () => ({
  FIXTURE_ENTRIES: [
    {
      id: 'single-rectangle',
      label: 'Open E2E fixture: single rectangle',
      workspaceId: 'e2e-single-rectangle',
      workspaceName: 'E2E single rectangle',
      viewport: { x: 360, y: 0, scale: 1 },
      build: (...args: unknown[]) => buildFixture(...args),
    },
  ],
}));

let E2EFixtureLauncher: (typeof import('@/features/e2e-fixtures/E2EFixtureLauncher'))['E2EFixtureLauncher'];

type DeleteMode = 'success' | 'error' | 'manual';

interface ControlledDeleteRequest extends IDBOpenDBRequest {
  succeed: () => void;
  fail: () => void;
  block: () => void;
}

let databasePresent = true;
let catalogPresent = true;
let deleteModes: DeleteMode[] = [];
let deleteRequests: ControlledDeleteRequest[] = [];

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createDeleteRequest(mode: DeleteMode): ControlledDeleteRequest {
  const request = {
    error: new Error('delete failed'),
    onsuccess: null,
    onerror: null,
    onblocked: null,
    succeed() {
      databasePresent = false;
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
  };
  return {
    sceneGraph,
    getPages: vi.fn(() => [{ id: 'page-1', sceneGraph }]),
    atomic: vi.fn(async (_label: string, mutation: () => void) => {
      if (options?.atomicError) throw options.atomicError;
      mutation();
    }),
    destroy: vi.fn(async () => undefined),
  };
}

function renderLauncher() {
  render(<E2EFixtureLauncher />);
  return screen.getByRole('button', {
    name: 'Open E2E fixture: single rectangle',
  });
}

describe('E2EFixtureLauncher failure lifecycle', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ E2EFixtureLauncher } =
      await import('@/features/e2e-fixtures/E2EFixtureLauncher'));
    databasePresent = true;
    catalogPresent = true;
    deleteModes = [];
    deleteRequests = [];
    navigate.mockReset();
    getCurrentTeam.mockReset().mockResolvedValue({ id: 'local-team' });
    listWorkspaces
      .mockReset()
      .mockImplementation(async () =>
        catalogPresent ? [{ id: 'e2e-single-rectangle' }] : [],
      );
    createCatalogWorkspace.mockReset().mockImplementation(async (input) => {
      catalogPresent = true;
      return input;
    });
    openWorkspaceDoc.mockReset();
    buildFixture.mockReset();
    vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
      const request = createDeleteRequest(deleteModes.shift() ?? 'success');
      deleteRequests.push(request);
      return request;
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('single-flights simultaneous activations through one reset, seed, and navigation', async () => {
    const fixtureDoc = makeDoc();
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return fixtureDoc;
      });
    deleteModes.push('manual');
    const button = renderLauncher();

    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(deleteRequests).toHaveLength(1));
    expect(button).toHaveProperty('disabled', true);
    deleteRequests[0]!.succeed();

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(getCurrentTeam).toHaveBeenCalledOnce();
    expect(openWorkspaceDoc).toHaveBeenCalledTimes(2);
    expect(fixtureDoc.atomic).toHaveBeenCalledOnce();
    expect(buildFixture).toHaveBeenCalledOnce();
  });

  it('treats blocked deletion as progress and continues after success', async () => {
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    deleteModes.push('manual');
    renderLauncher().click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));

    act(() => deleteRequests[0]!.block());
    expect((await screen.findByRole('status')).textContent).toContain(
      'Waiting for fixture database',
    );
    expect(navigate).not.toHaveBeenCalled();

    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  });

  it('cancels a stale owner after unmount and deletes partial content', async () => {
    const staleOpen = deferred<ReturnType<typeof makeDoc>>();
    openWorkspaceDoc.mockImplementationOnce(() => staleOpen.promise);
    const firstMount = render(<E2EFixtureLauncher />);
    screen
      .getByRole('button', {
        name: 'Open E2E fixture: single rectangle',
      })
      .click();
    await waitFor(() => expect(openWorkspaceDoc).toHaveBeenCalledOnce());

    firstMount.unmount();
    render(<E2EFixtureLauncher />);
    act(() => staleOpen.reject(new Error('late stale-open failure')));

    await waitFor(() => expect(deleteRequests).toHaveLength(1));
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(catalogPresent).toBe(true);
    expect(databasePresent).toBe(false);
  });

  it('preserves existing content when catalog access fails before destructive work', async () => {
    getCurrentTeam.mockRejectedValueOnce(new Error('catalog failed'));
    renderLauncher().click();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'catalog failed',
    );
    expect(openWorkspaceDoc).not.toHaveBeenCalled();
    expect(deleteRequests).toHaveLength(0);
    expect(databasePresent).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('preserves untouched fixture content when unmounted during catalog preflight', async () => {
    const preflight = deferred<unknown[]>();
    listWorkspaces.mockReturnValueOnce(preflight.promise);
    const view = render(<E2EFixtureLauncher />);
    screen
      .getByRole('button', {
        name: 'Open E2E fixture: single rectangle',
      })
      .click();
    await waitFor(() => expect(listWorkspaces).toHaveBeenCalledOnce());

    view.unmount();
    await act(async () => {
      preflight.resolve([{ id: 'e2e-single-rectangle' }]);
      await preflight.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(openWorkspaceDoc).not.toHaveBeenCalled();
    expect(deleteRequests).toHaveLength(0);
    expect(databasePresent).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('creates a missing durable fixture catalog slot before replacing content', async () => {
    catalogPresent = false;
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    renderLauncher().click();

    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(createCatalogWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'e2e-single-rectangle',
        name: 'E2E single rectangle',
        location: {
          kind: 'draft',
          teamId: 'local-team',
          ownerId: 'local-user',
        },
        actorId: 'local-user',
      }),
    );
    expect(catalogPresent).toBe(true);
  });

  it('releases and deletes partial content when atomic seeding fails', async () => {
    const fixtureDoc = makeDoc({
      atomicError: new Error('atomic failed'),
    });
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return fixtureDoc;
      });
    renderLauncher().click();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'atomic failed',
    );
    expect(fixtureDoc.destroy).toHaveBeenCalledOnce();
    expect(catalogPresent).toBe(true);
    expect(databasePresent).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('deletes prepared content when routing fails', async () => {
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    navigate.mockImplementationOnce(() => {
      throw new Error('navigation failed');
    });
    renderLauncher().click();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'navigation failed',
    );
    expect(catalogPresent).toBe(true);
    expect(databasePresent).toBe(false);
  });

  it('unlocks after failure so a retry can complete', async () => {
    openWorkspaceDoc
      .mockRejectedValueOnce(new Error('first attempt failed'))
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    const button = renderLauncher();
    button.click();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'first attempt failed',
    );

    await userEvent.setup().click(button);

    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(getCurrentTeam).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
