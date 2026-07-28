import { useRef, useSyncExternalStore } from 'react';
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
import { FIXTURE_ENTRIES, type E2EFixtureEntry } from './fixtureCatalog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';

const OPERATION_CANCELLED = Symbol('E2E fixture operation cancelled');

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

interface FixtureOperation {
  readonly owner: OwnerToken;
  readonly entry: E2EFixtureEntry;
  readonly catalog: WorkspaceCatalog;
  readonly userId: UserId;
  promise: Promise<void> | null;
}

interface FixtureResources {
  staleDoc: OpenWorkspaceDoc | null;
  doc: OpenWorkspaceDoc | null;
}

let snapshot: LauncherSnapshot = Object.freeze({
  busy: false,
  blocked: false,
  error: null,
  errorOwner: null,
});
const listeners = new Set<() => void>();
const owners = new Map<OwnerToken, LauncherOwner>();
let activeOperation: FixtureOperation | null = null;

function getSnapshot(): LauncherSnapshot {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: Partial<LauncherSnapshot>): void {
  const candidate = Object.freeze({ ...snapshot, ...next });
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

function isActiveOwner(operation: FixtureOperation): boolean {
  return activeOperation === operation && owners.has(operation.owner);
}

function assertActiveOwner(operation: FixtureOperation): void {
  if (!isActiveOwner(operation)) throw OPERATION_CANCELLED;
}

function setBlocked(operation: FixtureOperation, blocked: boolean): void {
  if (activeOperation === operation) publish({ blocked });
}

function deleteWorkspaceDatabase(operation: FixtureOperation): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(
      workspaceDbName(operation.entry.workspaceId),
    );
    request.onsuccess = () => {
      setBlocked(operation, false);
      resolve();
    };
    request.onerror = () =>
      reject(
        request.error ?? new Error('Failed to delete E2E fixture database'),
      );
    // `blocked` is a progress notification, not a terminal result. Only the
    // module coordinator is retained until this browser-owned request settles.
    request.onblocked = () => setBlocked(operation, true);
  });
}

async function releaseDoc(
  resources: FixtureResources,
  key: 'staleDoc' | 'doc',
): Promise<void> {
  const doc = resources[key];
  resources[key] = null;
  await doc?.destroy();
}

async function compensate(
  operation: FixtureOperation,
  resources: FixtureResources,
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
    : 'Failed to prepare E2E fixture';
}

async function ensureFixtureCatalogEntry(
  operation: FixtureOperation,
): Promise<void> {
  const team = await operation.catalog.getCurrentTeam();
  const drafts = await operation.catalog.listWorkspaces({
    kind: 'drafts',
    teamId: team.id,
    userId: operation.userId,
  });
  const workspaceId = operation.entry.workspaceId as WorkspaceId;
  if (drafts.some((workspace) => workspace.id === workspaceId)) return;

  await operation.catalog.createWorkspace({
    id: workspaceId,
    name: operation.entry.workspaceName,
    location: {
      kind: 'draft',
      teamId: team.id,
      ownerId: operation.userId,
    },
    actorId: operation.userId,
    at: Date.now(),
  });
}

async function runFixtureOperation(operation: FixtureOperation): Promise<void> {
  const { entry } = operation;
  const resources: FixtureResources = { staleDoc: null, doc: null };
  let destructiveWorkStarted = false;

  try {
    await ensureFixtureCatalogEntry(operation);
    assertActiveOwner(operation);
    // The durable catalog slot is reusable across fixture rebuilds. Only the
    // content database is destructively replaced from this boundary onward.
    destructiveWorkStarted = true;

    resources.staleDoc = await WorkspaceDoc.open({
      workspaceId: entry.workspaceId,
      workspaceName: entry.workspaceName,
    });
    assertActiveOwner(operation);
    await releaseDoc(resources, 'staleDoc');
    assertActiveOwner(operation);
    await deleteWorkspaceDatabase(operation);
    assertActiveOwner(operation);

    resources.doc = await WorkspaceDoc.open({
      workspaceId: entry.workspaceId,
      workspaceName: entry.workspaceName,
    });
    assertActiveOwner(operation);
    const page = resources.doc.getPages()[0];
    if (!page) throw new Error('E2E fixture workspace has no page');

    await runWorkspaceAction(
      resources.doc,
      'Prepare E2E fixture',
      (mutation) => {
        const scene = mutation.scene(page.id);
        for (const rootId of scene.getRootIds()) {
          scene.removeNode(rootId);
        }
        entry.build(scene);
      },
    );
    assertActiveOwner(operation);

    await releaseDoc(resources, 'doc');
    assertActiveOwner(operation);

    // Resolve navigation permission only at the final boundary. A remount owns
    // a different token and therefore cannot inherit the old click's success.
    const owner = owners.get(operation.owner);
    if (!owner) throw OPERATION_CANCELLED;
    useViewportStore.getState().setViewport(entry.viewport);
    owner.navigate(entry.workspaceId);
  } catch (primaryError) {
    const cancelled =
      primaryError === OPERATION_CANCELLED || !isActiveOwner(operation);
    const cleanupErrors =
      destructiveWorkStarted || cancelled
        ? await compensate(operation, resources)
        : [];
    if (cleanupErrors.length > 0) {
      console.error(
        '[E2EFixtureLauncher] cleanup failed after fixture preparation error',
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

function startFixture(
  owner: OwnerToken,
  entry: E2EFixtureEntry,
  catalog: WorkspaceCatalog,
  userId: UserId,
): void {
  if (activeOperation || !owners.has(owner)) return;

  const operation: FixtureOperation = {
    owner,
    entry,
    catalog,
    userId,
    promise: null,
  };
  activeOperation = operation;
  publish({ busy: true, blocked: false, error: null, errorOwner: null });
  operation.promise = runFixtureOperation(operation).finally(() => {
    if (activeOperation !== operation) return;
    activeOperation = null;
    publish({ busy: false, blocked: false });
  });
}

export function E2EFixtureLauncher() {
  const { navigate } = useNavigation();
  const { catalog, identity } = useWorkspaceCatalog();
  const owner = useRef<OwnerToken>(
    Symbol('E2E fixture launcher owner'),
  ).current;
  const launcher = useSyncExternalStore(subscribe, getSnapshot);

  useMountEffect(() =>
    registerOwner(owner, (workspaceId) =>
      navigate({ screen: 'editor', workspaceId }),
    ),
  );

  const error = launcher.errorOwner === owner ? launcher.error : null;

  return (
    <>
      {FIXTURE_ENTRIES.map((entry) => (
        <button
          key={entry.id}
          type='button'
          disabled={launcher.busy}
          onClick={() => startFixture(owner, entry, catalog, identity.userId)}
        >
          {entry.label}
        </button>
      ))}
      {launcher.blocked && (
        <p role='status'>Waiting for fixture database deletion to finish…</p>
      )}
      {error && <p role='alert'>{error}</p>}
    </>
  );
}
