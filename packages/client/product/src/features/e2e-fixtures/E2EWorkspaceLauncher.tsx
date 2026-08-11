import { useRef, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  WorkspaceDoc,
  workspaceDbName,
  type UserId,
  type WorkspaceCatalog,
  type WorkspaceId,
} from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import {
  E2E_WORKSPACE,
  INITIAL_E2E_SCENARIO,
  type E2EScenarioEntry,
} from './scenarioCatalog';
import { rebuildE2EScenario } from './scenarioWorkspace';
import {
  clearE2EApplicationStorage,
  type E2EApplicationStorageResetResult,
} from './appStorageReset';

const OPERATION_CANCELLED = Symbol('E2E workspace operation cancelled');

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
  catalog: WorkspaceCatalog;
  userId: UserId;
}

interface WorkspaceOperation {
  readonly owner: OwnerToken;
  readonly scenario: E2EScenarioEntry;
  readonly catalog: WorkspaceCatalog;
  readonly userId: UserId;
  promise: Promise<void> | null;
}

interface WorkspaceResources {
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
  catalog: WorkspaceCatalog,
  userId: UserId,
): () => void {
  owners.set(owner, { navigate, catalog, userId });
  return () => {
    // Removing the component-owned navigation callback is synchronous. The
    // operation retains only catalog data while a non-cancellable IDB request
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
        request.error ?? new Error('Failed to delete E2E workspace database'),
      );
    request.onblocked = () => setBlocked(operation, true);
  });
}

async function releaseDoc(
  resources: WorkspaceResources,
  key: 'staleDoc' | 'doc',
): Promise<void> {
  const doc = resources[key];
  resources[key] = null;
  await doc?.destroy();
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

  await safely(() => releaseDoc(resources, 'doc'));
  await safely(() => releaseDoc(resources, 'staleDoc'));
  await safely(() => deleteWorkspaceDatabase(operation));

  return cleanupErrors;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Failed to prepare E2E workspace';
}

async function ensureCatalogEntry(
  operation: WorkspaceOperation,
): Promise<void> {
  const team = await operation.catalog.getCurrentTeam();
  assertActiveOwner(operation);
  const drafts = await operation.catalog.listWorkspaces({
    kind: 'drafts',
    teamId: team.id,
    userId: operation.userId,
  });
  assertActiveOwner(operation);
  if (drafts.some((workspace) => workspace.id === E2E_WORKSPACE.id)) return;

  await operation.catalog.createWorkspace({
    id: E2E_WORKSPACE.id as WorkspaceId,
    name: E2E_WORKSPACE.name,
    location: {
      kind: 'draft',
      teamId: team.id,
      ownerId: operation.userId,
    },
    actorId: operation.userId,
    at: Date.now(),
  });
  assertActiveOwner(operation);
}

async function runWorkspaceOperation(
  operation: WorkspaceOperation,
): Promise<void> {
  const { scenario } = operation;
  const resources: WorkspaceResources = {
    staleDoc: null,
    doc: null,
  };
  let destructiveWorkStarted = false;

  try {
    resources.staleDoc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    assertActiveOwner(operation);

    destructiveWorkStarted = true;
    await releaseDoc(resources, 'staleDoc');
    assertActiveOwner(operation);
    await deleteWorkspaceDatabase(operation);
    assertActiveOwner(operation);

    resources.doc = await WorkspaceDoc.open({
      workspaceId: E2E_WORKSPACE.id,
      workspaceName: E2E_WORKSPACE.name,
    });
    assertActiveOwner(operation);
    await runWorkspaceAction(
      resources.doc,
      'Prepare E2E scenario',
      (mutation) => {
        rebuildE2EScenario(resources.doc!, mutation, scenario);
      },
    );
    assertActiveOwner(operation);

    await ensureCatalogEntry(operation);
    await releaseDoc(resources, 'doc');
    assertActiveOwner(operation);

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
        '[E2EWorkspaceLauncher] cleanup failed after workspace preparation error',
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
  if (activeOperation) return;
  const launcherOwner = owners.get(owner);
  if (!launcherOwner) return;

  const operation: WorkspaceOperation = {
    owner,
    scenario: INITIAL_E2E_SCENARIO,
    catalog: launcherOwner.catalog,
    userId: launcherOwner.userId,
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
  const { catalog, identity } = useWorkspaceCatalog();
  const owner = useRef<OwnerToken>(
    Symbol('E2E workspace launcher owner'),
  ).current;
  const launcher = useSyncExternalStore(subscribe, getSnapshot);
  const [storageReset, setStorageReset] = useState<
    | { readonly state: 'idle' | 'applying' }
    | ({ readonly state: 'ready' } & E2EApplicationStorageResetResult)
    | { readonly state: 'failed'; readonly reason: string }
  >({ state: 'idle' });

  useMountEffect(() =>
    registerOwner(
      owner,
      (workspaceId) => navigate({ screen: 'editor', workspaceId }),
      catalog,
      identity.userId,
    ),
  );

  const error = launcher.errorOwner === owner ? launcher.error : null;

  return (
    <>
      <button
        type='button'
        disabled={launcher.busy}
        onClick={() => startWorkspace(owner)}
      >
        Open E2E workspace
      </button>
      <button
        type='button'
        disabled={storageReset.state === 'applying'}
        onClick={() => {
          setStorageReset({ state: 'applying' });
          void catalog
            .destroy()
            .then(() => clearE2EApplicationStorage())
            .then((result) => setStorageReset({ state: 'ready', ...result }))
            .catch((error: unknown) => {
              setStorageReset({
                state: 'failed',
                reason:
                  error instanceof Error
                    ? error.message
                    : 'Failed to clear E2E application storage',
              });
            });
        }}
      >
        Clear E2E application storage
      </button>
      <input
        type='text'
        readOnly
        aria-label='E2E application storage reset status'
        value={JSON.stringify(storageReset)}
        className='sr-only'
      />
      {launcher.blocked && (
        <p role='status'>
          Waiting for E2E workspace database deletion to finish…
        </p>
      )}
      {error && <p role='alert'>{error}</p>}
    </>
  );
}
