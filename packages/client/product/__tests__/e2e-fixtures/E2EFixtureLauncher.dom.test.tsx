import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { createNode } from '@repo/engine/nodes';
import {
  WorkspaceDoc,
  createWorkspaceIndex,
  workspaceDbName,
} from '@repo/workspace';
import { RouterProvider } from '@/navigation/RouterProvider';
import { E2EFixtureLauncher } from '@/features/e2e-fixtures/E2EFixtureLauncher';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

const WORKSPACE_ID = 'e2e-single-rectangle';

function deleteFixtureDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(WORKSPACE_ID));
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Failed to delete fixture database'));
    request.onblocked = () => reject(new Error('Fixture database deletion was blocked'));
  });
}

async function clearFixture(): Promise<void> {
  const doc = await WorkspaceDoc.open({ workspaceId: WORKSPACE_ID });
  await doc.destroy();
  await deleteFixtureDatabase();

  const index = await createWorkspaceIndex();
  index.removeWorkspace(WORKSPACE_ID);
  await index.destroy();
}

describe('E2EFixtureLauncher', () => {
  beforeEach(async () => {
    window.history.replaceState({}, '', '/');
    useViewportStore.getState().resetViewport();
    await clearFixture();
  });

  afterEach(async () => {
    await clearFixture();
    window.history.replaceState({}, '', '/');
  });

  it('replaces the fixed workspace with one deterministic root before navigating', async () => {
    const staleDoc = await WorkspaceDoc.open({ workspaceId: WORKSPACE_ID });
    const staleGraph = staleDoc.getPages()[0]!.sceneGraph;
    await staleDoc.atomic('Seed stale fixture', () => {
      staleGraph.addNode(createNode('frame'), null);
      staleGraph.addNode(createNode('ellipse'), null);
    });
    await staleDoc.destroy();

    render(
      <RouterProvider>
        <E2EFixtureLauncher />
      </RouterProvider>,
    );

    await userEvent.setup().click(
      screen.getByRole('button', { name: 'Open E2E fixture: single rectangle' }),
    );

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/editor/${WORKSPACE_ID}`);
    });

    const fixtureDoc = await WorkspaceDoc.open({ workspaceId: WORKSPACE_ID });
    const nodes = [...fixtureDoc.getPages()[0]!.sceneGraph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      name: 'Movable rectangle',
      type: 'rect',
      parentId: null,
      components: { transform: { x: 200, y: 200, width: 100, height: 100 } },
    });

    const { x, y, scale } = useViewportStore.getState();
    expect({ x, y, scale }).toEqual({ x: 360, y: 0, scale: 1 });
    const initialScreenBounds = {
      left: x + 200 * scale,
      top: y + 200 * scale,
      right: x + 300 * scale,
      bottom: y + 300 * scale,
    };
    const movedScreenBounds = {
      left: x + 320 * scale,
      top: y + 280 * scale,
      right: x + 420 * scale,
      bottom: y + 380 * scale,
    };
    const unobscuredCanvas = { left: 322, top: 0, right: 928, bottom: 800 };
    for (const bounds of [initialScreenBounds, movedScreenBounds]) {
      expect(bounds.left).toBeGreaterThanOrEqual(unobscuredCanvas.left);
      expect(bounds.top).toBeGreaterThanOrEqual(unobscuredCanvas.top);
      expect(bounds.right).toBeLessThanOrEqual(unobscuredCanvas.right);
      expect(bounds.bottom).toBeLessThanOrEqual(unobscuredCanvas.bottom);
    }
    await fixtureDoc.destroy();

    const index = await createWorkspaceIndex();
    expect(index.listWorkspaces().filter((entry) => entry.id === WORKSPACE_ID)).toHaveLength(1);
    await index.destroy();
  });
});
