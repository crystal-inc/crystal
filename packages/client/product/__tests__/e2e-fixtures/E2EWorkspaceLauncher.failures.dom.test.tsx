import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigate = vi.fn();
const createWorkspaceIndex = vi.fn();
const openWorkspaceDoc = vi.fn();
const buildScenario = vi.fn();

vi.mock("@/navigation/RouterProvider", () => ({
  useNavigation: () => ({ navigate, route: { screen: "picker" } }),
}));

vi.mock("@repo/workspace", () => ({
  createWorkspaceIndex: () => createWorkspaceIndex(),
  workspaceDbName: (workspaceId: string) => `workspace-${workspaceId}`,
  WorkspaceDoc: { open: (options: unknown) => openWorkspaceDoc(options) },
}));

vi.mock("@/features/editor/core/workspace/workspaceActions", () => ({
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

vi.mock("@/features/e2e-fixtures/scenarioCatalog", () => ({
  E2E_WORKSPACE: {
    id: "e2e-workspace",
    name: "E2E workspace",
  },
  INITIAL_E2E_SCENARIO: {
    id: "empty",
    pages: [{ key: "main", name: "Page 1" }],
    activePageKey: "main",
    viewport: { x: 0, y: 0, scale: 1 },
    build: (...args: unknown[]) => buildScenario(...args),
  },
}));

let E2EWorkspaceLauncher: (typeof import("@/features/e2e-fixtures/E2EWorkspaceLauncher"))["E2EWorkspaceLauncher"];

type DeleteMode = "success" | "error" | "manual";

interface ControlledDeleteRequest extends IDBOpenDBRequest {
  succeed: () => void;
  fail: () => void;
  block: () => void;
}

let databasePresent = true;
let indexPresent = true;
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
    error: new Error("delete failed"),
    onsuccess: null,
    onerror: null,
    onblocked: null,
    succeed() {
      databasePresent = false;
      request.onsuccess?.(new Event("success") as IDBVersionChangeEvent);
    },
    fail() {
      request.onerror?.(new Event("error"));
    },
    block() {
      request.onblocked?.(new Event("blocked") as IDBVersionChangeEvent);
    },
  } as unknown as ControlledDeleteRequest;

  if (mode !== "manual") {
    queueMicrotask(() =>
      mode === "success" ? request.succeed() : request.fail(),
    );
  }
  return request;
}

function makeIndex() {
  return {
    removeWorkspace: vi.fn(() => {
      indexPresent = false;
    }),
    addWorkspace: vi.fn(() => {
      indexPresent = true;
    }),
    destroy: vi.fn(async () => {}),
  };
}

function makeDoc(options?: { atomicError?: Error }) {
  const sceneGraph = {
    getRootIds: vi.fn(() => ["stale-root"]),
    removeNode: vi.fn(),
    getAllNodes: vi.fn(() => new Map()),
  };
  const page = { id: "page-1", name: "Page 1", sceneGraph };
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
  return screen.getByRole("button", { name: "Open E2E workspace" });
}

describe("E2EWorkspaceLauncher failure lifecycle", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ E2EWorkspaceLauncher } =
      await import("@/features/e2e-fixtures/E2EWorkspaceLauncher"));
    databasePresent = true;
    indexPresent = true;
    deleteModes = [];
    deleteRequests = [];
    navigate.mockReset();
    createWorkspaceIndex
      .mockReset()
      .mockImplementation(async () => makeIndex());
    openWorkspaceDoc.mockReset();
    buildScenario.mockReset();
    vi.spyOn(indexedDB, "deleteDatabase").mockImplementation(() => {
      const request = createDeleteRequest(deleteModes.shift() ?? "success");
      deleteRequests.push(request);
      return request;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("single-flights simultaneous activations through one reset, seed, and navigation", async () => {
    const staleDoc = makeDoc();
    const fixtureDoc = makeDoc();
    openWorkspaceDoc
      .mockResolvedValueOnce(staleDoc)
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return fixtureDoc;
      });
    deleteModes.push("manual");
    const button = renderLauncher();

    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(deleteRequests).toHaveLength(1));
    expect(button).toHaveProperty("disabled", true);
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(1);
    deleteRequests[0]!.succeed();

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(openWorkspaceDoc).toHaveBeenCalledTimes(2);
    expect(fixtureDoc.atomic).toHaveBeenCalledTimes(1);
    expect(buildScenario).toHaveBeenCalledTimes(1);
  });

  it("treats blocked deletion as progress and continues after the request succeeds", async () => {
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockResolvedValueOnce(makeDoc());
    deleteModes.push("manual");
    renderLauncher().click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));

    act(() => deleteRequests[0]!.block());
    expect((await screen.findByRole("status")).textContent).toContain(
      "Waiting for E2E workspace database",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();

    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  });

  it("keeps one reset across blocked unmount/remount and cancels the stale owner", async () => {
    openWorkspaceDoc.mockImplementation(async () => {
      databasePresent = true;
      return makeDoc();
    });
    deleteModes.push("manual", "manual");
    const firstMount = render(<E2EWorkspaceLauncher />);
    screen.getByRole("button", { name: "Open E2E workspace" }).click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));
    act(() => deleteRequests[0]!.block());

    firstMount.unmount();
    render(<E2EWorkspaceLauncher />);
    const remountedButton = screen.getByRole("button", {
      name: "Open E2E workspace",
    });
    const remountWasDisabled = (remountedButton as HTMLButtonElement).disabled;
    expect(screen.getByRole("status").textContent).toContain(
      "Waiting for E2E workspace database",
    );
    remountedButton.click();
    const acquisitionsBeforeUnblock = createWorkspaceIndex.mock.calls.length;

    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => expect(deleteRequests).toHaveLength(2));
    act(() => deleteRequests[1]!.succeed());
    await waitFor(() =>
      expect(remountedButton).toHaveProperty("disabled", false),
    );

    expect(remountWasDisabled).toBe(true);
    expect(acquisitionsBeforeUnblock).toBe(1);
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(1);
    expect(openWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
  });

  it("compensates when the requesting owner unmounts after seed but before navigation", async () => {
    const releaseIndex = deferred<void>();
    const heldIndex = makeIndex();
    heldIndex.destroy.mockImplementationOnce(() => releaseIndex.promise);
    createWorkspaceIndex
      .mockReset()
      .mockResolvedValueOnce(heldIndex)
      .mockImplementation(async () => makeIndex());
    openWorkspaceDoc.mockImplementation(async () => {
      databasePresent = true;
      return makeDoc();
    });
    const firstMount = render(<E2EWorkspaceLauncher />);
    screen.getByRole("button", { name: "Open E2E workspace" }).click();
    await waitFor(() => expect(heldIndex.destroy).toHaveBeenCalledTimes(1));

    firstMount.unmount();
    render(<E2EWorkspaceLauncher />);
    const remountedButton = screen.getByRole("button", {
      name: "Open E2E workspace",
    });
    const remountWasDisabled = (remountedButton as HTMLButtonElement).disabled;
    act(() => releaseIndex.resolve());
    await waitFor(() => {
      expect(
        createWorkspaceIndex.mock.calls.length + navigate.mock.calls.length,
      ).toBe(2);
    });

    expect(remountWasDisabled).toBe(true);
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
  });

  it("enables a remount only after cancellation settles, then runs one fresh success", async () => {
    openWorkspaceDoc.mockImplementation(async () => {
      databasePresent = true;
      return makeDoc();
    });
    deleteModes.push("manual", "manual");
    const firstMount = render(<E2EWorkspaceLauncher />);
    screen.getByRole("button", { name: "Open E2E workspace" }).click();
    await waitFor(() => expect(deleteRequests).toHaveLength(1));

    firstMount.unmount();
    render(<E2EWorkspaceLauncher />);
    const remountedButton = screen.getByRole("button", {
      name: "Open E2E workspace",
    });
    const remountWasDisabled = (remountedButton as HTMLButtonElement).disabled;
    act(() => deleteRequests[0]!.succeed());
    await waitFor(() => {
      expect(
        navigate.mock.calls.length + deleteRequests.length,
      ).toBeGreaterThanOrEqual(2);
    });
    if (deleteRequests[1]) act(() => deleteRequests[1]!.succeed());
    await waitFor(() =>
      expect(remountedButton).toHaveProperty("disabled", false),
    );
    const navigationCountBeforeFreshClick = navigate.mock.calls.length;

    remountedButton.click();
    await waitFor(() => expect(navigate).toHaveBeenCalled());

    expect(remountWasDisabled).toBe(true);
    expect(navigationCountBeforeFreshClick).toBe(0);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(2);
    expect(openWorkspaceDoc).toHaveBeenCalledTimes(3);
  });

  it("retains no component callback when an in-flight failure settles after unmount", async () => {
    const staleOpen = deferred<ReturnType<typeof makeDoc>>();
    openWorkspaceDoc.mockImplementationOnce(() => staleOpen.promise);
    const firstMount = render(<E2EWorkspaceLauncher />);
    screen.getByRole("button", { name: "Open E2E workspace" }).click();
    await waitFor(() => expect(openWorkspaceDoc).toHaveBeenCalledTimes(1));

    firstMount.unmount();
    render(<E2EWorkspaceLauncher />);
    const remountedButton = screen.getByRole("button", {
      name: "Open E2E workspace",
    });
    const remountWasDisabled = (remountedButton as HTMLButtonElement).disabled;
    act(() => staleOpen.reject(new Error("late stale-open failure")));
    await waitFor(() =>
      expect(remountedButton).toHaveProperty("disabled", false),
    );

    expect(remountWasDisabled).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
  });

  it("preserves existing workspace data when index acquisition fails before mutation", async () => {
    createWorkspaceIndex.mockRejectedValueOnce(new Error("index open failed"));
    renderLauncher().click();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "index open failed",
    );
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(1);
    expect(deleteRequests).toHaveLength(0);
    expect(indexPresent).toBe(true);
    expect(databasePresent).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("compensates to an absent index and database when stale-document opening fails", async () => {
    openWorkspaceDoc.mockRejectedValueOnce(new Error("stale open failed"));
    renderLauncher().click();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "stale open failed",
    );
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("removes the re-added index entry when opening the fresh document fails", async () => {
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockRejectedValueOnce(new Error("fresh open failed"));
    renderLauncher().click();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "fresh open failed",
    );
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("releases the fresh document and deletes partial data when atomic seeding fails", async () => {
    const fixtureDoc = makeDoc({ atomicError: new Error("atomic failed") });
    openWorkspaceDoc
      .mockResolvedValueOnce(makeDoc())
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return fixtureDoc;
      });
    renderLauncher().click();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "atomic failed",
    );
    expect(fixtureDoc.destroy).toHaveBeenCalledTimes(1);
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("compensates a routing failure after seed handles have been released", async () => {
    const staleDoc = makeDoc();
    const fixtureDoc = makeDoc();
    openWorkspaceDoc
      .mockResolvedValueOnce(staleDoc)
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return fixtureDoc;
      });
    navigate.mockImplementationOnce(() => {
      throw new Error("navigation failed");
    });
    renderLauncher().click();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "navigation failed",
    );
    expect(staleDoc.destroy).toHaveBeenCalledTimes(1);
    expect(fixtureDoc.destroy).toHaveBeenCalledTimes(1);
    expect(indexPresent).toBe(false);
    expect(databasePresent).toBe(false);
  });

  it("clears the lock after failure so retry starts a fresh successful lifecycle", async () => {
    openWorkspaceDoc
      .mockRejectedValueOnce(new Error("first attempt failed"))
      .mockResolvedValueOnce(makeDoc())
      .mockImplementationOnce(async () => {
        databasePresent = true;
        return makeDoc();
      });
    const button = renderLauncher();
    button.click();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "first attempt failed",
    );

    await userEvent.setup().click(button);

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(createWorkspaceIndex).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
