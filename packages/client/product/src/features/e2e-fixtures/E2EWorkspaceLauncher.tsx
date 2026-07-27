import { useRef, useSyncExternalStore } from "react";
import { useMountEffect } from "@repo/shared/react";
import {
  WorkspaceDoc,
  createWorkspaceIndex,
  workspaceDbName,
} from "@repo/workspace";
import { useNavigation } from "@/navigation/RouterProvider";
import { useViewportStore } from "@/features/editor/core/stores/viewport";
import { runWorkspaceAction } from "@/features/editor/core/workspace/workspaceActions";
import {
  E2E_WORKSPACE,
  INITIAL_E2E_SCENARIO,
  type E2EScenarioEntry,
} from "./scenarioCatalog";

const OPERATION_CANCELLED = Symbol("E2E workspace operation cancelled");

type WorkspaceIndex = Awaited<ReturnType<typeof createWorkspaceIndex>>;
type OpenWorkspaceDoc = Awaited<ReturnType<typeof WorkspaceDoc.open>>;
type OwnerToken = symbol;

interface LauncherSnapshot {
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly error: string | null;
  readonly errorOwner: OwnerToken | null;
}

interface LauncherOwner {
  navigate: (workspaceId: string) => void;
}

interface WorkspaceOperation {
  readonly owner: OwnerToken;
  readonly scenario: E2EScenarioEntry;
  promise: Promise<void> | null;
}

interface WorkspaceResources {
  index: WorkspaceIndex | null;
  staleDoc: OpenWorkspaceDoc | null;
  doc: OpenWorkspaceDoc | null;
}

let snapshot: LauncherSnapshot = {
  busy: false,
  blocked: false,
  error: null,
  errorOwner: null,
};
const listeners = new Set<() => void>();
const owners = new Map<OwnerToken, LauncherOwner>();
let activeOperation: WorkspaceOperation | null = null;

function getSnapshot(): LauncherSnapshot {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: Partial<LauncherSnapshot>): void {
  const candidate = { ...snapshot, ...next };
  if (
    candidate.busy === snapshot.busy &&
    candidate.blocked === snapshot.blocked &&
    candidate.error === snapshot.error &&
    candidate.errorOwner === snapshot.errorOwner
  )
    return;
  snapshot = candidate;
  for (const listener of listeners) listener();
}

function registerOwner(
  owner: OwnerToken,
  navigate: (workspaceId: string) => void,
): () => void {
  owners.set(owner, { navigate });
  return () => {
    // Removing the only component-owned callback is synchronous. The operation
    // record retains just this opaque token while any non-cancellable IDB request
    // settles, so blocked work cannot retain an unmounted component closure.
    owners.delete(owner);
    if (snapshot.errorOwner === owner)
      publish({ error: null, errorOwner: null });
  };
}

function isActiveOwner(operation: WorkspaceOperation): boolean {
  return activeOperation === operation && owners.has(operation.owner);
}

function assertActiveOwner(operation: WorkspaceOperation): void {
  if (!isActiveOwner(operation)) throw OPERATION_CANCELLED;
}

function setBlocked(operation: WorkspaceOperation, blocked: boolean): void {
  if (activeOperation === operation) publish({ blocked });
}

function deleteWorkspaceDatabase(operation: WorkspaceOperation): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(E2E_WORKSPACE.id));
    request.onsuccess = () => {
      setBlocked(operation, false);
      resolve();
    };
    request.onerror = () =>
      reject(
        request.error ?? new Error("Failed to delete E2E workspace database"),
      );
    // `blocked` is a progress notification, not a terminal result. Only the
    // module coordinator is retained until this browser-owned request settles.
    request.onblocked = () => setBlocked(operation, true);
  });
}

async function releaseDoc(
  resources: WorkspaceResources,
  key: "staleDoc" | "doc",
): Promise<void> {
  const doc = resources[key];
  resources[key] = null;
  await doc?.destroy();
}

async function releaseIndex(resources: WorkspaceResources): Promise<void> {
  const index = resources.index;
  resources.index = null;
  await index?.destroy();
}

async function compensate(
  operation: WorkspaceOperation,
  resources: WorkspaceResources,
): Promise<unknown[]> {
  const cleanupErrors: unknown[] = [];
  const safely = async (cleanup: () => void | Promise<void>) => {
    try {
      await cleanup();
    } catch (error) {
      cleanupErrors.push(error);
    }
  };

  await safely(() => releaseDoc(resources, "doc"));
  await safely(() => releaseDoc(resources, "staleDoc"));

  let cleanupIndex = resources.index;
  resources.index = null;
  if (!cleanupIndex) {
    try {
      cleanupIndex = await createWorkspaceIndex();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (cleanupIndex) {
    await safely(() => cleanupIndex.removeWorkspace(E2E_WORKSPACE.id));
    await safely(() => cleanupIndex.destroy());
  }
  await safely(() => deleteWorkspaceDatabase(operation));

  return cleanupErrors;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Failed to prepare E2E workspace";
}

async function runWorkspaceOperation(
  operation: WorkspaceOperation,
): Promise<void> {
  const { scenario } = operation;
  const resources: WorkspaceResources = {
    index: null,
    staleDoc: null,
    doc: null,
  };
  let destructiveWorkStarted = false;

  try {
    resources.index = await createWorkspaceIndex();
    assertActiveOwner(operation);
    // Mark before the mutation because an implementation may mutate and then
    // throw. Acquisition failure alone must preserve an existing workspace.
    destructiveWorkStarted = true;
    resources.index.removeWorkspace(E2E_WORKSPACE.id);

    resources.staleDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    assertActiveOwner(operation);
    await releaseDoc(resources, "staleDoc");
    assertActiveOwner(operation);
    await deleteWorkspaceDatabase(operation);
    assertActiveOwner(operation);

    resources.index.addWorkspace(E2E_WORKSPACE);
    resources.doc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    assertActiveOwner(operation);
    const page = resources.doc.getPages()[0];
    if (!page) throw new Error("E2E workspace has no page");

    await runWorkspaceAction(
      resources.doc,
      "Prepare E2E scenario",
      (mutation) => {
        const scene = mutation.scene(page.id);
        for (const rootId of scene.getRootIds()) {
          scene.removeNode(rootId);
        }
        scenario.build(scene);
      },
    );
    assertActiveOwner(operation);

    await releaseDoc(resources, "doc");
    assertActiveOwner(operation);
    await releaseIndex(resources);
    assertActiveOwner(operation);

    // Resolve navigation permission only at the final boundary. A remount owns
    // a different token and therefore cannot inherit the old click's success.
    const owner = owners.get(operation.owner);
    if (!owner) throw OPERATION_CANCELLED;
    useViewportStore.getState().setViewport(scenario.viewport);
    owner.navigate(E2E_WORKSPACE.id);
  } catch (primaryError) {
    const cancelled =
      primaryError === OPERATION_CANCELLED || !isActiveOwner(operation);
    const cleanupErrors =
      destructiveWorkStarted || cancelled
        ? await compensate(operation, resources)
        : [];
    if (cleanupErrors.length > 0) {
      console.error(
        "[E2EWorkspaceLauncher] cleanup failed after workspace preparation error",
        new AggregateError(cleanupErrors),
      );
    }
    if (!cancelled && isActiveOwner(operation)) {
      publish({
        error: errorMessage(primaryError),
        errorOwner: operation.owner,
      });
    }
  }
}

function startWorkspace(owner: OwnerToken): void {
  if (activeOperation || !owners.has(owner)) return;

  const operation: WorkspaceOperation = {
    owner,
    scenario: INITIAL_E2E_SCENARIO,
    promise: null,
  };
  activeOperation = operation;
  publish({ busy: true, blocked: false, error: null, errorOwner: null });
  operation.promise = runWorkspaceOperation(operation).finally(() => {
    if (activeOperation !== operation) return;
    activeOperation = null;
    publish({ busy: false, blocked: false });
  });
}

export function E2EWorkspaceLauncher() {
  const { navigate } = useNavigation();
  const owner = useRef<OwnerToken>(
    Symbol("E2E workspace launcher owner"),
  ).current;
  const launcher = useSyncExternalStore(subscribe, getSnapshot);

  useMountEffect(() =>
    registerOwner(owner, (workspaceId) =>
      navigate({ screen: "editor", workspaceId }),
    ),
  );

  const error = launcher.errorOwner === owner ? launcher.error : null;

  return (
    <>
      <button
        type="button"
        disabled={launcher.busy}
        onClick={() => startWorkspace(owner)}
      >
        Open E2E workspace
      </button>
      {launcher.blocked && (
        <p role="status">
          Waiting for E2E workspace database deletion to finish…
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
