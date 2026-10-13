import { releaseWorkspaceCollaboration } from './collaboration/documentPresence';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceDocOptions,
} from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import {
  WorkspaceConnectionProvider,
  WorkspaceDocProvider,
  WorkspaceHeadProvider,
  type WorkspaceConnectionActions,
} from './WorkspaceDocContext';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeClient,
  type WorkspaceRealtimeClientOptions,
} from './workspaceRealtimeClient';
import {
  createWorkspaceHeadController,
  type WorkspaceHeadController,
  type WorkspaceHeadStore,
} from './workspaceHead';
import {
  createWorkspaceEditAuthority,
  bindWorkspaceEditAuthority,
  type WorkspaceAccess,
} from './workspaceEditAuthority';
import { WorkspacePermissionStatus } from './WorkspacePermissionStatus';
import { WorkspaceAccessDeniedError } from './hydrateFromAuthority';
import { workspaceHeadRegistry } from './workspaceHeadRegistry';
import { useDocumentSync } from './documentSync/DocumentSyncProvider';
import {
  hydrateFromAuthority,
  WorkspaceProtocolRetiredError,
} from './hydrateFromAuthority';

/** A server-proven hosted view was exposed by this acquisition before access ended. */
export class WorkspaceViewRevokedError extends WorkspaceAccessDeniedError {
  constructor() {
    super();
    this.name = 'WorkspaceViewRevokedError';
  }
}

export type WorkspaceRealtimeOpenDocument = (input: {
  workspaceId: string;
  cacheKey?: string;
  onFreshDocument?: WorkspaceDocOptions['onFreshDocument'];
}) => Promise<WorkspaceDoc>;

const awaitAuthority = async () => 'await-authority' as const;

export type WorkspaceRealtimeProviderClientFactory = (
  options: WorkspaceRealtimeClientOptions,
) => WorkspaceRealtimeClient;

export type WorkspaceAccessReadResult =
  | WorkspaceAccess
  | Readonly<{ kind: 'legacy-realtime' }>;

export interface WorkspaceRealtimeProviderProps {
  /** Frozen hosted acquisition identity. Positive legacy selection keeps the default cache. */
  readonly cacheKey?: string;
  /** Hosted acquisition must supply the current resource read. Local runtimes omit this callback. */
  readonly readAccess?: () => Promise<WorkspaceAccessReadResult>;
  readonly subscribeAccessChanges?: (refresh: () => void) => () => void;
  readonly documentId: string;
  readonly roomId?: string;
  readonly endpoint: string;
  readonly webSocketProtocols: WorkspaceRealtimeClientOptions['webSocketProtocols'];
  readonly children: ReactNode;
  readonly fallback?: ReactNode;
  /** A failure screen; `retry` is `null` when reopening cannot help (a retired protocol). */
  readonly failed?: (error: Error, retry: (() => void) | null) => ReactNode;
  /** Shown while a document that waits for its first head cannot reach the server. */
  readonly offline?: (retry: () => void) => ReactNode;
  readonly openDocument?: WorkspaceRealtimeOpenDocument;
  readonly createClient?: WorkspaceRealtimeProviderClientFactory;
  readonly onError?: (error: unknown) => void;
  readonly reauthorizeWebSocketProtocols?: WorkspaceRealtimeClientOptions['reauthorizeWebSocketProtocols'];
  /** Authorized document reads (snapshot and replay), forwarded to the client. */
  readonly fetchDocument?: WorkspaceRealtimeClientOptions['fetch'];
  /** The signed-in user, forwarded to the client to track that user's agent runs in undo. */
  readonly currentUserId?: WorkspaceRealtimeClientOptions['currentUserId'];
}

type OpenResource = Readonly<{
  document: WorkspaceDoc;
  head: WorkspaceHeadController;
  client: WorkspaceRealtimeClient;
  connection: WorkspaceConnectionActions;
  /** Retracts this document's head from the application-lifetime registry. */
  unpublishHead: () => void;
}>;

type AwaitingAuthority = Readonly<{
  head: WorkspaceHeadStore;
  retry: () => void;
}>;

/** The fallback while a document waits for its first head, unless the socket is offline. */
function AwaitingAuthorityFallback({
  awaiting,
  fallback,
  offline,
}: {
  readonly awaiting: AwaitingAuthority;
  readonly fallback: ReactNode;
  readonly offline: WorkspaceRealtimeProviderProps['offline'];
}) {
  const connectivity = useSyncExternalStore(
    awaiting.head.subscribe,
    () => awaiting.head.getSnapshot().connectivity,
  );
  if (connectivity !== 'offline') return fallback;
  if (offline) return offline(awaiting.retry);
  return (
    <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
      <p className='text-title text-foreground-muted' role='status'>
        Can&apos;t reach the server. Still trying to open this file…
      </p>
      <button type='button' onClick={awaiting.retry}>
        Retry connection
      </button>
    </main>
  );
}

interface DocumentLifecycle {
  open(
    documentId: string,
    factory: () => Promise<OpenResource>,
  ): Promise<OpenResource>;
  drain(documentId: string, opening: Promise<OpenResource>): Promise<void>;
}

// A route can unmount the entire provider while its pooled document is still retiring.
// Share only the retirement barrier; permission and document instances remain acquisition-owned.
const retiringDocuments = new Map<string, Promise<void>>();
function createDocumentLifecycle(): DocumentLifecycle {
  let barrier = Promise.resolve();
  return Object.freeze({
    open(documentId: string, factory: () => Promise<OpenResource>) {
      return Promise.all([barrier, retiringDocuments.get(documentId)]).then(
        factory,
      );
    },
    drain(documentId: string, opening: Promise<OpenResource>) {
      const dispose = async (): Promise<void> => {
        let resource: OpenResource;
        try {
          resource = await opening;
        } catch {
          return;
        }
        try {
          resource.unpublishHead();
          await resource.client.dispose();
        } finally {
          releaseWorkspaceCollaboration(resource.document);
          await resource.document.destroy();
        }
      };
      barrier = barrier.then(dispose, dispose).catch(() => undefined);
      const retirement = barrier;
      retiringDocuments.set(documentId, retirement);
      void retirement.then(() => {
        if (retiringDocuments.get(documentId) === retirement)
          retiringDocuments.delete(documentId);
      });
      return barrier;
    },
  });
}

function WorkspaceRealtimeDocumentProvider({
  lifecycle,
  documentId,
  roomId,
  endpoint,
  webSocketProtocols,
  children,
  fallback = null,
  failed,
  offline,
  openDocument = WorkspaceDoc.open,
  createClient = createWorkspaceRealtimeClient,
  retryOpening,
  onError,
  reauthorizeWebSocketProtocols,
  fetchDocument,
  currentUserId,
  readAccess,
  cacheKey,
  subscribeAccessChanges,
}: WorkspaceRealtimeProviderProps & {
  readonly lifecycle: DocumentLifecycle;
  readonly retryOpening: () => void;
}) {
  const [resource, setResource] = useState<OpenResource | null>(null);
  const [awaiting, setAwaiting] = useState<AwaitingAuthority | null>(null);
  const [failure, setFailure] = useState<Readonly<{
    error: Error;
    retryable: boolean;
  }> | null>(null);
  const sync = useDocumentSync();
  const [authority] = useState(() =>
    createWorkspaceEditAuthority(
      readAccess
        ? undefined
        : {
            capabilities: { canView: true, canEdit: true },
            authorizationVersion: 'local-runtime',
          },
    ),
  );
  const [permissionError, setPermissionError] = useState<string | null>(null);

  useMountEffect(() => {
    let cancelled = false;
    let detachSync: (() => void) | undefined;
    let detachAuthority: (() => void) | undefined;
    let detachChanges: (() => void) | undefined;
    let detachHead: (() => void) | undefined;
    let retired = false;
    let refreshEpoch = 0;
    let generationReady = !readAccess;
    let legacyRealtime = false;
    let poolKey = workspaceDbName(documentId, cacheKey);
    let legacyViewVerified = false;
    let viewExposed = false;
    let openedResource: OpenResource | undefined;
    let acquiredDocument: WorkspaceDoc | undefined;
    let guardBound = false;
    const bindDocument = () => {
      if (!acquiredDocument || guardBound) return;
      bindWorkspaceEditAuthority(acquiredDocument, authority);
      guardBound = true;
    };
    const exposeHydrated = () => {
      if (
        !openedResource ||
        cancelled ||
        retired ||
        (legacyRealtime && !legacyViewVerified)
      )
        return;
      const opened = openedResource;
      void opened.document.whenHydrated().then(
        () => {
          if (
            !cancelled &&
            !retired &&
            (!legacyRealtime || legacyViewVerified)
          ) {
            bindDocument();
            viewExposed = true;
            setResource(opened);
          }
        },
        () => undefined,
      );
    };
    let currentAccess: WorkspaceAccess | undefined;
    const publishAccess = () => {
      if (!currentAccess || cancelled || retired) return;
      authority.update({
        ...currentAccess,
        capabilities: {
          canView: currentAccess.capabilities.canView,
          canEdit: currentAccess.capabilities.canEdit && generationReady,
        },
      });
      setPermissionError(
        currentAccess.capabilities.canEdit && !generationReady
          ? 'Connecting to verify this file. Editing will be available when sync is ready.'
          : null,
      );
    };
    const retire = (sessionEnded = false, classifyViewLoss = true) => {
      if (cancelled || retired) return;
      const establishedViewLost =
        classifyViewLoss &&
        viewExposed &&
        !!readAccess &&
        generationReady &&
        currentAccess?.capabilities.canView === true;
      retired = true;
      ++refreshEpoch;
      authority.update({
        capabilities: { canView: false, canEdit: false },
        authorizationVersion: authority.getSnapshot().authorizationVersion,
      });
      bindDocument();
      setResource(null);
      setAwaiting(null);
      detachAuthority?.();
      detachSync?.();
      detachChanges?.();
      detachHead?.();
      detachChanges = undefined;
      detachHead = undefined;
      if (!sessionEnded)
        setFailure({
          error: establishedViewLost
            ? new WorkspaceViewRevokedError()
            : new WorkspaceAccessDeniedError(),
          retryable: true,
        });
      if (opening) void lifecycle.drain(poolKey, opening);
    };
    const refreshAccess = async (reason?: 'reconnect') => {
      if (cancelled || retired || !readAccess) return;
      const epoch = ++refreshEpoch;
      const keepOfflineEdit =
        reason === 'reconnect' &&
        generationReady &&
        authority.getSnapshot().status === 'edit';
      if (!keepOfflineEdit)
        authority.update({
          capabilities: { canView: true, canEdit: false },
          authorizationVersion: authority.getSnapshot().authorizationVersion,
        });
      try {
        const access = await readAccess();
        if (cancelled || retired || epoch !== refreshEpoch) return;
        if ('kind' in access) {
          legacyRealtime = true;
          return;
        }
        legacyRealtime = false;
        if (!access.capabilities.canView) {
          retire();
          return;
        }
        currentAccess = access;
        publishAccess();
      } catch (error) {
        if (cancelled || retired || epoch !== refreshEpoch) return;
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : null;
        if (status === 401 || status === 403 || status === 404) {
          retire(false, status !== 401);
          return;
        }
        setPermissionError(
          keepOfflineEdit
            ? 'Offline changes cannot sync until access is checked.'
            : 'Access could not be checked. Editing is paused.',
        );
        throw error;
      }
    };
    const fail = (error: unknown) => {
      if (cancelled) return;
      setFailure({
        error:
          error instanceof Error
            ? error
            : new Error('Could not open this workspace.'),
        retryable: !(error instanceof WorkspaceProtocolRetiredError),
      });
      onError?.(error);
    };
    const opening = (async () => {
      await refreshAccess();
      if (cancelled || retired) throw new WorkspaceAccessDeniedError();
      const selectedCacheKey = legacyRealtime ? undefined : cacheKey;
      poolKey = workspaceDbName(documentId, selectedCacheKey);
      return lifecycle.open(poolKey, async () => {
        if (cancelled || retired) throw new WorkspaceAccessDeniedError();
        // Only the sync runtime can report a missing document and seed it, so
        // without one a fresh document keeps its local seed.
        const document = await openDocument({
          workspaceId: documentId,
          ...(selectedCacheKey === undefined
            ? {}
            : { cacheKey: selectedCacheKey }),
          onFreshDocument: sync ? awaitAuthority : undefined,
        });
        let unpublishHead: (() => void) | undefined;
        try {
          const head = createWorkspaceHeadController(documentId);
          // Publish before the socket starts: anything composed at application
          // lifetime reads the head through the registry, and must observe the
          // real store from the first authoritative frame onwards.
          unpublishHead = workspaceHeadRegistry.publish(documentId, head.store);
          acquiredDocument = document;
          // An uninitialized document has no interactive runtime. Its server-confirmed
          // seed/hydration must complete before binding the local mutation guard.
          if (!document.isAwaitingAuthority() || cancelled || retired)
            bindDocument();
          const client = createClient({
            refreshAccess,
            onRoomAccess: (access) => {
              if (!legacyRealtime || cancelled || retired) return;
              legacyViewVerified = true;
              currentAccess = {
                authorizationVersion: '',
                capabilities: {
                  canView: true,
                  canEdit: access === 'owner' || access === 'editor',
                },
              };
              publishAccess();
              exposeHydrated();
            },
            document,
            roomId,
            endpoint,
            webSocketProtocols,
            head,
            reauthorizeWebSocketProtocols,
            fetch: fetchDocument,
            currentUserId,
            freezeRealtimeUpdate: sync?.freezeRealtimeUpdate
              ? (input) => sync.freezeRealtimeUpdate!(document, input)
              : undefined,
            acknowledgeRealtimeUpdate: sync?.acknowledgeRealtimeUpdate
              ? (input, receipt) =>
                  sync.acknowledgeRealtimeUpdate!(document, input, receipt)
              : undefined,
            enqueueLargeUpdate: sync?.enqueueDocumentUpdate
              ? (input) => sync.enqueueDocumentUpdate!(document, input)
              : sync?.enqueueLargeUpdate,
            waitForPendingUpdates: sync
              ? (signal) =>
                  sync.waitForPendingUpdates(documentId, signal, document)
              : undefined,
          });
          const connection = {
            retry: () => {
              void client.retryConnection().catch((error: unknown) => {
                onError?.(error);
              });
            },
          };
          return Object.freeze({
            document,
            head,
            client,
            connection,
            unpublishHead,
          });
        } catch (error) {
          unpublishHead?.();
          await document.destroy();
          throw error;
        }
      });
    })();

    void opening
      .then((opened) => {
        if (cancelled || retired) return;
        openedResource = opened;
        detachHead = opened.head.store.subscribe(() => {
          const snapshot = opened.head.store.getSnapshot();
          if (snapshot.connectivity === 'revoked') {
            retire(snapshot.syncFailure === 'session-ended');
            return;
          }
          if (!generationReady && snapshot.generation !== null) {
            generationReady = true;
            publishAccess();
          }
        });
        detachChanges = subscribeAccessChanges?.(() => {
          void refreshAccess().catch(onError ?? (() => undefined));
        });
        if (opened.document.isAwaitingAuthority())
          setAwaiting({
            head: opened.head.store,
            retry: opened.connection.retry,
          });
        detachAuthority = hydrateFromAuthority(
          opened.document,
          opened.head.store,
          fail,
        );
        exposeHydrated();
        let connecting = false;
        const connect = () => {
          if (cancelled || connecting) return;
          connecting = true;
          void opened.client.start().catch((error: unknown) => {
            connecting = false;
            if (!cancelled) onError?.(error);
          });
        };
        if (sync) detachSync = sync.ensureConnected(opened.document, connect);
        else connect();
      })
      .catch(fail);

    return () => {
      cancelled = true;
      ++refreshEpoch;
      authority.update({
        capabilities: { canView: false, canEdit: false },
        authorizationVersion: authority.getSnapshot().authorizationVersion,
      });
      bindDocument();
      detachAuthority?.();
      detachSync?.();
      detachChanges?.();
      detachHead?.();
      if (!retired) void lifecycle.drain(poolKey, opening);
    };
  });

  if (failure) {
    if (failed)
      return (
        <>
          {failed(failure.error, failure.retryable ? retryOpening : null)}
          <WorkspacePermissionStatus
            authority={authority}
            permissionError={permissionError}
            documentId={documentId}
          />
        </>
      );
    return (
      <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
        <p role='alert'>{failure.error.message}</p>
        <WorkspacePermissionStatus
          authority={authority}
          permissionError={permissionError}
          documentId={documentId}
        />
        {failure.retryable ? (
          <button type='button' onClick={retryOpening}>
            Retry connection
          </button>
        ) : null}
      </main>
    );
  }
  if (!resource)
    return awaiting ? (
      <AwaitingAuthorityFallback
        awaiting={awaiting}
        fallback={fallback}
        offline={offline}
      />
    ) : (
      fallback
    );
  return (
    <WorkspaceDocProvider value={resource.document}>
      <WorkspaceHeadProvider value={resource.head.store}>
        <WorkspaceConnectionProvider value={resource.connection}>
          <WorkspacePermissionStatus
            authority={authority}
            permissionError={permissionError}
            documentId={documentId}
          />
          {children}
        </WorkspaceConnectionProvider>
      </WorkspaceHeadProvider>
    </WorkspaceDocProvider>
  );
}

/**
 * One route-owned provider per open document. The keyed inner boundary lets a
 * document switch use mount-only acquisition while the stable lifecycle waits
 * for the prior socket/listeners/document to drain before opening the next IDB
 * document.
 */
export function WorkspaceRealtimeProvider(
  props: WorkspaceRealtimeProviderProps,
) {
  const [lifecycle] = useState(createDocumentLifecycle);
  const [attempt, setAttempt] = useState(0);
  return (
    <WorkspaceRealtimeDocumentProvider
      key={JSON.stringify([props.documentId, attempt])}
      {...props}
      lifecycle={lifecycle}
      retryOpening={() => setAttempt((value) => value + 1)}
    />
  );
}
