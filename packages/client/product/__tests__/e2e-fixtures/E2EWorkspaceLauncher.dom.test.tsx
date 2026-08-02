import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  WorkspaceDoc,
  createWorkspaceIndex,
  workspaceDbName,
} from "@repo/workspace";
import { RouterProvider } from "@/navigation/RouterProvider";
import { E2EWorkspaceLauncher } from "@/features/e2e-fixtures/E2EWorkspaceLauncher";
import { useViewportStore } from "@/features/editor/core/stores/viewport";
import { E2E_WORKSPACE } from "@/features/e2e-fixtures/scenarioCatalog";

import { createTestNode } from '@repo/engine/testing';

function deleteWorkspaceDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(E2E_WORKSPACE.id));
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(
        request.error ?? new Error("Failed to delete E2E workspace database"),
      );
    request.onblocked = () =>
      reject(new Error("E2E workspace database deletion was blocked"));
  });
}

async function clearWorkspace(): Promise<void> {
  const doc = await WorkspaceDoc.open({ workspaceId: E2E_WORKSPACE.id });
  await doc.destroy();
  await deleteWorkspaceDatabase();

  const index = await createWorkspaceIndex();
  index.removeWorkspace(E2E_WORKSPACE.id);
  await index.destroy();
}

describe("E2EWorkspaceLauncher", () => {
  beforeEach(async () => {
    window.history.replaceState({}, "", "/");
    useViewportStore.getState().resetViewport();
    await clearWorkspace();
  });

  afterEach(async () => {
    await clearWorkspace();
    window.history.replaceState({}, "", "/");
  });

  it("replaces the canonical workspace with the empty scenario before navigating", async () => {
    const staleDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    const staleGraph = staleDoc.getPages()[0]!.sceneGraph;
    await staleDoc.atomic("Seed stale E2E workspace", () => {
      staleGraph.addNode(createTestNode("frame"), null);
      staleGraph.addNode(createTestNode("ellipse"), null);
    });
    await staleDoc.destroy();

    render(
      <RouterProvider>
        <E2EWorkspaceLauncher />
      </RouterProvider>,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Open E2E workspace" }));

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/editor/${E2E_WORKSPACE.id}`);
    });

    const preparedDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    expect([
      ...preparedDoc.getPages()[0]!.sceneGraph.getAllNodes().values(),
    ]).toEqual([]);
    await preparedDoc.destroy();

    const { x, y, scale } = useViewportStore.getState();
    expect({ x, y, scale }).toEqual({ x: 0, y: 0, scale: 1 });

    const index = await createWorkspaceIndex();
    expect(
      index.listWorkspaces().filter((entry) => entry.id === E2E_WORKSPACE.id),
    ).toEqual([expect.objectContaining(E2E_WORKSPACE)]);
    await index.destroy();
  });
});
