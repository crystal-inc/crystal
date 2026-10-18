import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceId,
} from '@repo/workspace';
import { RouterProvider } from '@/navigation/RouterProvider';
import { ApiProvider } from '@/shared/api/ApiProvider';
import {
  RequireWorkspaceCatalog,
  WorkspaceCatalogProvider,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { E2EWorkspaceLauncher } from '@/features/e2e-fixtures/E2EWorkspaceLauncher';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  E2E_SCENARIO_ENTRIES,
  E2E_PROJECT,
  E2E_WORKSPACE,
} from '@/features/e2e-fixtures/scenarioCatalog';
import { createTestNode } from '@repo/engine/testing';
import { createFakeWorkspaceCatalog } from '../features/workspace-catalog/_fakeCatalog';

function deleteWorkspaceDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(E2E_WORKSPACE.id));
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(
        request.error ?? new Error('Failed to delete E2E workspace database'),
      );
    request.onblocked = () =>
      reject(new Error('E2E workspace database deletion was blocked'));
  });
}

async function clearWorkspace(): Promise<void> {
  const doc = await WorkspaceDoc.open({ workspaceId: E2E_WORKSPACE.id });
  await doc.destroy();
  await deleteWorkspaceDatabase();
}

function renderLauncher() {
  const view = createFakeWorkspaceCatalog();
  // The fake stores plain `Workspace` records; `listWorkspaces` returns the
  // catalog projection, which adds the two fields the fake never tracks.
  view.catalog.listWorkspaces = async () =>
    view.workspaces.map((workspace) => ({
      ...workspace,
      lastOpenedAt: null,
      thumbnail: null,
    }));
  const queryOptions: WorkspaceCatalogContextValue['queryOptions'] = {
    networkMode: 'always',
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  };
  const mutationOptions: WorkspaceCatalogContextValue['mutationOptions'] = {
    networkMode: 'always',
    retry: false,
  };

  render(
    <ApiProvider>
      <WorkspaceCatalogProvider
        service={{
          createWorkspaceCatalog: async () => view.catalog,
          queryOptions,
          mutationOptions,
        }}
      >
        <RequireWorkspaceCatalog>
          <RouterProvider>
            <E2EWorkspaceLauncher />
          </RouterProvider>
        </RequireWorkspaceCatalog>
      </WorkspaceCatalogProvider>
    </ApiProvider>,
  );

  return view;
}

describe('E2EWorkspaceLauncher', () => {
  beforeEach(async () => {
    window.history.replaceState({}, '', '/');
    useViewportStore.getState().resetViewport();
    await clearWorkspace();
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await clearWorkspace();
    window.history.replaceState({}, '', '/');
  });

  it('replaces the canonical document, registers it in the catalog, and navigates', async () => {
    const staleDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    const staleGraph = staleDoc.getPages()[0]!.sceneGraph;
    await staleDoc.atomic('Seed stale E2E workspace', () => {
      staleGraph.addNode(createTestNode('frame'), null);
      staleGraph.addNode(createTestNode('ellipse'), null);
    });
    await staleDoc.destroy();

    const view = renderLauncher();
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Open E2E workspace' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/editor/${E2E_WORKSPACE.id}`);
    });
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');

    const preparedDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    expect([
      ...preparedDoc.getPages()[0]!.sceneGraph.getAllNodes().values(),
    ]).toEqual([]);
    await preparedDoc.destroy();

    expect(useViewportStore.getState()).toMatchObject({
      x: 0,
      y: 0,
      scale: 1,
    });
    expect(view.workspaces).toEqual([
      expect.objectContaining({
        id: E2E_WORKSPACE.id,
        name: E2E_WORKSPACE.name,
        location: expect.objectContaining({
          kind: 'project',
          projectId: E2E_PROJECT.id,
        }),
      }),
    ]);
    expect(
      E2E_SCENARIO_ENTRIES.some(
        (scenario) => scenario.id === 'selection-transforms',
      ),
    ).toBe(true);
  });

  it('opens an existing metadata entry without replacing its persisted Yjs history', async () => {
    const old = await WorkspaceDoc.open({ workspaceId: E2E_WORKSPACE.id });
    const originalPage = old.getPages()[0]!.id;
    await old.atomic('Keep existing fixture history', () => {
      old.getPages()[0]!.sceneGraph.addNode(createTestNode('frame'), null);
    });
    const snapshot = old.captureSnapshot();
    await old.destroy();
    const view = renderLauncher();
    await view.catalog.createWorkspace({
      id: E2E_WORKSPACE.id as WorkspaceId,
      name: E2E_WORKSPACE.name,
      location: { kind: 'draft', userId: view.identity.userId },
      actorId: view.identity.userId,
      at: 1,
    });
    const open = vi.spyOn(WorkspaceDoc, 'open');
    const erase = vi.spyOn(indexedDB, 'deleteDatabase');
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Open E2E workspace' }));
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/editor/${E2E_WORKSPACE.id}`),
    );
    expect(open).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
    const retained = await WorkspaceDoc.open({ workspaceId: E2E_WORKSPACE.id });
    expect(retained.getPages().map((page) => page.id)).toEqual([originalPage]);
    expect(retained.captureSnapshot().update).toEqual(snapshot.update);
    await retained.destroy();
    expect(view.workspaces).toHaveLength(1);
  });

  it('leaves an absent cold cache empty for the normal authoritative open', async () => {
    const authority = await WorkspaceDoc.createEphemeral({
      workspaceId: E2E_WORKSPACE.id,
    });
    const originalPage = authority.getPages()[0]!.id;
    const snapshot = authority.captureSnapshot();
    const view = renderLauncher();
    await view.catalog.createWorkspace({
      id: E2E_WORKSPACE.id as WorkspaceId,
      name: E2E_WORKSPACE.name,
      location: { kind: 'draft', userId: view.identity.userId },
      actorId: view.identity.userId,
      at: 1,
    });
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Open E2E workspace' }));
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/editor/${E2E_WORKSPACE.id}`),
    );
    const opened = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      onFreshDocument: async () => 'await-authority',
    });
    try {
      expect(opened.isAwaitingAuthority()).toBe(true);
      Y.applyUpdate(opened.ydoc, snapshot.update, 'authority');
      await opened.completeFreshHydration('authoritative');
      expect(opened.getPages().map((page) => page.id)).toEqual([originalPage]);
    } finally {
      await opened.destroy();
      await authority.destroy();
    }
  });

  it('clears persisted application storage before reporting a cold-reset boundary ready', async () => {
    localStorage.setItem('persisted-setting', 'value');
    sessionStorage.setItem('editing-memory', 'value');
    renderLauncher();

    await userEvent.setup().click(
      await screen.findByRole('button', {
        name: 'Clear E2E application storage',
      }),
    );

    await waitFor(() => {
      expect(
        JSON.parse(
          screen
            .getByLabelText('E2E application storage reset status')
            .getAttribute('value') ?? '{}',
        ),
      ).toMatchObject({ state: 'ready' });
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
