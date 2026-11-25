import { sceneMirrorHeadStart } from '@/features/editor/core/render-mirror/sceneMirrorPreview';
import {
  abandonOpening,
  beginOpening,
  markOpening,
} from '@/features/editor/core/opening/openingProgress';
import { releaseWorkspaceCollaboration } from './collaboration/documentPresence';
import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  WorkspaceDoc,
  workspaceDbName,
  type CompactWorkspaceOptions,
  type WorkspaceBackend,
  type WorkspaceDocOptions,
} from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { devTrace } from '@repo/shared';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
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
  type WorkspaceAccessRefreshReason,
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
import { RetainWorkspaceDocumentContext } from './workspaceDocumentHandoff';
import { WorkspaceAccessDeniedError } from './hydrateFromAuthority';
import { workspaceHeadRegistry } from './workspaceHeadRegistry';
import { workspaceOpenErrorMessage } from './workspaceOpenErrorMessage';
import { awaitWorkspaceActionsIdle } from './workspaceActions';
import {
  useDocumentSync,
  WithoutDocumentSync,
} from './documentSync/DocumentSyncProvider';
import {
  hydrateFromAuthority,
  WorkspaceProtocolRetiredError,
  WorkspaceUpdateRejectedError,
} from './hydrateFromAuthority';
import {
  openCompactDocumentSession,
  type CompactDocumentSession,
  type CompactDocumentSessionInput,
} from './compactDocumentSession';
import type { CompactSnapshotLoad } from './compactRealtimeClient';
import { documentFormatFor, rememberDocumentFormat } from './documentFormat';
import { awaitWorkspaceFill } from '@/features/workspace-runtime/workspaceFills';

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
  /** The store the server holds the document in (see `documentFormat.ts`). */
  backend?: WorkspaceBackend;
  compact?: CompactWorkspaceOptions;
}) => Promise<WorkspaceDoc>;

const awaitAuthority = async () => 'await-authority' as const;

export type WorkspaceRealtimeProviderClientFactory = (
  options: WorkspaceRealtimeClientOptions,
) => WorkspaceRealtimeClient;

export type WorkspaceAccessReadResult =
  | WorkspaceAccess
  | Readonly<{ kind: 'legacy-realtime' }>;

export interface WorkspaceRealtimeProviderProps {
  /** Logical file identity for opening state, derived pictures and protocol hints. */
  readonly openingKey?: string;
  /** Frozen hosted acquisition identity. Positive legacy selection keeps the default cache. */
  readonly cacheKey?: string;
  /** Captured origin lifetime transfers to the canonical resource's last borrower. */
  readonly releaseOrigin?: () => void;
  readonly resolveDocumentConfiguration?: (
    documentId: string,
  ) => Omit<WorkspaceRealtimeProviderProps, 'documentId' | 'children'>;
  /** Hosted acquisition must supply the current resource read. Local runtimes omit this callback. */
  readonly readAccess?: () => Promise<WorkspaceAccessReadResult>;
  readonly subscribeAccessChanges?: (
    refresh: (reason?: 'reconnect') => void,
  ) => () => void;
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
  /** Test seam: client options of a compact document's v4 session (socket factory, timers, …). */
  readonly compactClientOptions?: CompactDocumentSessionInput['clientOptions'];
}

type ResourceSnapshot = Readonly<{
  hydrated: boolean;
  permissionError: string | null;
  /**
   * The authority's current status is not yet a server answer: access is being
   * read (first open, or a re-check after an access change), and editing is
   * paused meanwhile. The pause is real; calling it "View only" is not, until
   * the server says so.
   */
  accessPending: boolean;
  failure: { error: Error; retry: (() => void) | null } | null;
  /**
   * The document must be opened again: the server holds it in the other
   * format, or a compact snapshot superseded the open copy. The lifecycle
   * retires this resource and every borrower remounts onto a fresh one.
   */
  reopen: boolean;
}>;
/** What the resource needs of a realtime client, v3 or v4. */
type ResourceClient = Pick<
  WorkspaceRealtimeClient,
  'start' | 'retryConnection' | 'dispose'
>;
export type OpenResource = Readonly<{
  document: WorkspaceDoc;
  head: WorkspaceHeadController;
  client: ResourceClient;
  connection: WorkspaceConnectionActions;
  authority: ReturnType<typeof createWorkspaceEditAuthority>;
  fetchDocument: WorkspaceRealtimeProviderProps['fetchDocument'];
  connect(): void;
  refreshAccess(reason?: 'reconnect'): Promise<void>;
  getSnapshot(): ResourceSnapshot;
  subscribe(listener: () => void): () => void;
  dispose(): Promise<void>;
}>;

type AwaitingAuthority = Readonly<{
  head: WorkspaceHeadStore;
  retry: () => void;
}>;

const subscribeNothing = () => () => undefined;

/** The fallback while a document waits for its first head, unless the socket is offline. */
function AwaitingAuthorityFallback({
  documentId,
  failed,
  awaiting,
  fallback,
  offline,
}: {
  readonly documentId: string;
  readonly failed: WorkspaceRealtimeProviderProps['failed'];
  readonly awaiting: AwaitingAuthority;
  readonly fallback: ReactNode;
  readonly offline: WorkspaceRealtimeProviderProps['offline'];
}) {
  const sync = useDocumentSync();
  const syncStatus = useSyncExternalStore(
    sync?.subscribeStatus ?? subscribeNothing,
    () => sync?.getStatus?.(documentId) ?? null,
  );
  const connectivity = useSyncExternalStore(
    awaiting.head.subscribe,
    () => awaiting.head.getSnapshot().connectivity,
  );
  if (syncStatus?.status === 'unsynced' && syncStatus.error) {
    // Refused changes are an out-of-sync document, never an access answer.
    const error =
      syncStatus.failure === 'update-rejected'
        ? new WorkspaceUpdateRejectedError()
        : new Error(syncStatus.error);
    const retryWorkspace = sync?.retryWorkspace;
    const retry = retryWorkspace
      ? () => {
          void retryWorkspace(documentId).catch(() => undefined);
        }
      : null;
    if (failed) return failed(error, retry);
    return (
      <main>
        <p role='alert'>{error.message}</p>
        {retry && (
          <button type='button' onClick={retry}>
            Retry connection
          </button>
        )}
      </main>
    );
  }
  if (connectivity !== 'offline') return fallback;
  if (offline) return offline(awaiting.retry);
  return (
    <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
      <InlineNotice
        appearance='surface'
        severity='warning'
        action={{ label: 'Retry connection', onClick: awaiting.retry }}
      >
        Can&apos;t reach the server. Still trying to open this file…
      </InlineNotice>
    </main>
  );
}

export interface DocumentLifecycle {
  open(
    id: string,
    factory: (signal: AbortSignal) => Promise<OpenResource>,
  ): Promise<OpenResource>;
  drain(id: string, opening: Promise<OpenResource>): Promise<void>;
  retain(id: string, opening: Promise<OpenResource>): (() => void) | undefined;
}
// Retirement belongs to the exact account/session/link cache, even after a route unmount.
const retiringDocuments = new Map<string, Promise<void>>();
export function createDocumentLifecycle(): DocumentLifecycle {
  const owners = new Map<
    string,
    {
      opening: Promise<OpenResource>;
      borrowers: number;
      acquisition: AbortController;
      unsubscribe?: () => void;
    }
  >();
  let barrier = Promise.resolve();
  const retireOwner = (
    id: string,
    opening: Promise<OpenResource>,
  ): Promise<void> => {
    const owner = owners.get(id);
    if (!owner || owner.opening !== opening) return Promise.resolve();
    owners.delete(id);
    owner.unsubscribe?.();
    // The final borrower can leave before hydration has produced a resource.
    owner.acquisition.abort();
    const dispose = async () => {
      try {
        await (await opening).dispose();
      } catch {
        /* Rejected acquisitions own no resource. */
      }
    };
    barrier = barrier.then(dispose, dispose).catch(() => undefined);
    const retirement = barrier;
    retiringDocuments.set(id, retirement);
    void retirement.then(() => {
      if (retiringDocuments.get(id) === retirement)
        retiringDocuments.delete(id);
    });
    return retirement;
  };
  const drain = (id: string, opening: Promise<OpenResource>) => {
    const owner = owners.get(id);
    if (!owner || owner.opening !== opening) return Promise.resolve();
    if (--owner.borrowers > 0) return Promise.resolve();
    return retireOwner(id, opening);
  };
  return {
    open(id, factory) {
      const existing = owners.get(id);
      if (existing) {
        existing.borrowers++;
        return existing.opening;
      }
      const acquisition = new AbortController();
      const opening = Promise.all([barrier, retiringDocuments.get(id)]).then(
        () => {
          acquisition.signal.throwIfAborted();
          return factory(acquisition.signal);
        },
      );
      const owner: {
        opening: Promise<OpenResource>;
        borrowers: number;
        acquisition: AbortController;
        unsubscribe?: () => void;
      } = { opening, borrowers: 1, acquisition };
      owners.set(id, owner);
      void opening
        .then((resource) => {
          if (owners.get(id) !== owner) return;
          const check = () => {
            if (
              resource.authority.getSnapshot().status === 'revoked' ||
              resource.getSnapshot().reopen
            )
              void retireOwner(id, opening);
          };
          owner.unsubscribe = resource.subscribe(check);
          check();
          if (owners.get(id) === owner) resource.connect();
        })
        .catch(() => undefined);
      void opening.catch(() => {
        if (owners.get(id)?.opening === opening) owners.delete(id);
      });
      return opening;
    },
    drain,
    retain(id, opening) {
      const owner = owners.get(id);
      if (!owner || owner.opening !== opening) return;
      owner.borrowers++;
      let retained = true;
      return () => {
        if (!retained) return;
        retained = false;
        void drain(id, opening);
      };
    },
  };
}

export type WorkspaceRealtimeConfiguration = Omit<
  WorkspaceRealtimeProviderProps,
  'documentId' | 'children'
>;
const RealtimeContext = createContext<{
  lifecycle: DocumentLifecycle;
  configuration: WorkspaceRealtimeConfiguration;
} | null>(null);
const ResourceTransportContext = createContext<{
  document: WorkspaceDoc;
  fetch: WorkspaceRealtimeProviderProps['fetchDocument'];
} | null>(null);
/** An explicitly local view has no inherited hosted connection or authority head. */
export function LocalWorkspaceTransportScope({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <RealtimeContext value={null}>
      <ResourceTransportContext value={null}>
        <WorkspaceHeadProvider value={null}>
          <WorkspaceConnectionProvider value={null}>
            <WithoutDocumentSync>{children}</WithoutDocumentSync>
          </WorkspaceConnectionProvider>
        </WorkspaceHeadProvider>
      </ResourceTransportContext>
    </RealtimeContext>
  );
}
/** Captured document origin for services attached to this acquired canvas. */
export function useWorkspaceResourceTransport(document: WorkspaceDoc) {
  const origin = use(ResourceTransportContext);
  return origin?.document === document ? origin.fetch : undefined;
}
export function WorkspaceRealtimeScope({
  configuration,
  children,
  lifecycle: providedLifecycle,
}: {
  lifecycle?: DocumentLifecycle;
  configuration: WorkspaceRealtimeConfiguration;
  children: ReactNode;
}) {
  const [ownedLifecycle] = useState(createDocumentLifecycle);
  const lifecycle = providedLifecycle ?? ownedLifecycle;
  return (
    <RealtimeContext value={{ lifecycle, configuration }}>
      {children}
    </RealtimeContext>
  );
}
export function useWorkspaceRealtimeConfiguration() {
  return use(RealtimeContext)?.configuration ?? null;
}

/**
 * A compact snapshot the replaced resource downloaded, for its successor to
 * open from (keyed by the document's cache identity). `pending` is refreshed
 * with the replaced document's last unanswered batches when it is disposed.
 */
const compactHandoffs = new Map<string, { load: CompactSnapshotLoad }>();

class CompactFormatMismatch extends Error {
  constructor() {
    super('DOCUMENT_FORMAT_YJS');
  }
}

/** Authority and connection callbacks live with the pooled resource, never with its first React borrower. */
export async function openHostedWorkspaceResource(
  props: WorkspaceRealtimeProviderProps,
  sync: ReturnType<typeof useDocumentSync>,
  initialAccess: WorkspaceAccessReadResult | undefined,
  signal: AbortSignal,
): Promise<OpenResource> {
  const { documentId, readAccess, cacheKey, subscribeAccessChanges, onError } =
    props;
  let legacyRealtime = initialAccess !== undefined && 'kind' in initialAccess;
  let currentAccess: WorkspaceAccess | undefined =
    initialAccess && !('kind' in initialAccess) ? initialAccess : undefined;
  let generationReady = !readAccess;
  let legacyViewVerified = false;
  let retired = false;
  let disposed = false;
  let guardBound = false;
  let refreshEpoch = 0;
  let snapshot: ResourceSnapshot = {
    hydrated: false,
    permissionError: null,
    accessPending: !!readAccess && currentAccess === undefined,
    failure: null,
    reopen: false,
  };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<ResourceSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const authority = createWorkspaceEditAuthority(
    readAccess
      ? undefined
      : {
          capabilities: { canView: true, canEdit: true },
          authorizationVersion: 'local-runtime',
        },
  );
  // This device's last picture of the file reaches the screen before loading
  // the document holds the thread (bounded; nothing waits without a picture).
  const openingKey = props.openingKey ?? documentId;
  beginOpening(openingKey);
  await sceneMirrorHeadStart(openingKey);
  markOpening(openingKey, 'document');
  const openDocument = props.openDocument ?? WorkspaceDoc.open;
  const documentCacheKey =
    legacyRealtime || cacheKey === undefined ? undefined : cacheKey;
  const handoffKey = workspaceDbName(documentId, documentCacheKey);
  // The server's format is authoritative; this is the last answer it gave
  // (or the configured default), corrected by a format close on connect.
  const format = documentFormatFor(openingKey);
  /** Late-bound: the compact session may answer before the handlers below exist. */
  const sessionHandlers: {
    onRoomAccess:
      | ((access: 'owner' | 'editor' | 'commenter' | 'viewer') => void)
      | null;
    refreshAccess: ((reason?: 'reconnect') => Promise<void>) | null;
    reopen:
      | ((format: WorkspaceBackend, load?: CompactSnapshotLoad) => void)
      | null;
  } = { onRoomAccess: null, refreshAccess: null, reopen: null };
  let earlyRoomAccess: 'owner' | 'editor' | 'commenter' | 'viewer' | undefined;
  let compactSession: CompactDocumentSession | null = null;
  const compactHead =
    format === 'compact' ? createWorkspaceHeadController(documentId) : null;
  const openCompact = async (): Promise<WorkspaceDoc> => {
    const handoff = compactHandoffs.get(handoffKey);
    compactHandoffs.delete(handoffKey);
    let mismatch = false;
    const session = await openCompactDocumentSession({
      signal,
      documentId,
      ...(documentCacheKey === undefined ? {} : { cacheKey: documentCacheKey }),
      roomId: props.roomId,
      endpoint: props.endpoint,
      webSocketProtocols: props.webSocketProtocols,
      reauthorizeWebSocketProtocols: props.reauthorizeWebSocketProtocols,
      fetch: props.fetchDocument,
      head: compactHead!,
      openDocument: (input) => openDocument(input),
      reopenFrom: handoff?.load ?? null,
      refreshAccess: async (reason) => {
        await sessionHandlers.refreshAccess?.(reason);
      },
      onRoomAccess: (access) => {
        if (sessionHandlers.onRoomAccess) sessionHandlers.onRoomAccess(access);
        else earlyRoomAccess = access;
      },
      onFormatMismatch: () => {
        mismatch = true;
        sessionHandlers.reopen?.('yjs');
      },
      onReplace: (load) => sessionHandlers.reopen?.('compact', load),
      whenImagesPublished: sync?.whenImagesPublished
        ? () => sync.whenImagesPublished!(documentId)
        : undefined,
      clientOptions: props.compactClientOptions,
    });
    compactSession = session;
    try {
      return await session.document;
    } catch (error) {
      await session.dispose();
      compactSession = null;
      if (mismatch) throw new CompactFormatMismatch();
      throw error;
    }
  };
  const openYjs = () =>
    openDocument({
      workspaceId: documentId,
      ...(documentCacheKey === undefined ? {} : { cacheKey: documentCacheKey }),
      onFreshDocument: sync ? awaitAuthority : undefined,
      backend: 'yjs',
    });
  let opened: { document: WorkspaceDoc; format: WorkspaceBackend };
  try {
    signal.throwIfAborted();
    if (format === 'compact') {
      try {
        opened = { document: await openCompact(), format: 'compact' };
      } catch (error) {
        // The server holds it as Yjs and nothing was opened yet: open it so.
        if (!(error instanceof CompactFormatMismatch)) throw error;
        rememberDocumentFormat(openingKey, 'yjs');
        opened = { document: await openYjs(), format: 'yjs' };
      }
    } else opened = { document: await openYjs(), format: 'yjs' };
  } catch (error) {
    abandonOpening(openingKey);
    props.releaseOrigin?.();
    throw error;
  }
  const document = opened.document;
  // Assigned inside `openCompact` (TypeScript cannot see that through the closure).
  const session =
    opened.format === 'compact'
      ? (compactSession as CompactDocumentSession | null)
      : null;
  markOpening(openingKey, 'document-loaded');
  let unpublishHead: (() => void) | undefined;
  let detachAuthority: (() => void) | undefined;
  let detachChanges: (() => void) | undefined;
  let detachHead: (() => void) | undefined;
  let detachSync = () => {};
  let client: ResourceClient | undefined;
  let clientStarted = false;
  let clientDisposal: Promise<void> | undefined;
  const stopClient = () =>
    (clientDisposal ??=
      (session ? session.dispose() : client?.dispose()) ?? Promise.resolve());
  const detachResourceObservers = () => {
    const stopAuthority = detachAuthority;
    const stopChanges = detachChanges;
    const stopHead = detachHead;
    const stopSync = detachSync;
    detachAuthority = undefined;
    detachChanges = undefined;
    detachHead = undefined;
    detachSync = () => {};
    stopAuthority?.();
    stopChanges?.();
    stopHead?.();
    stopSync();
  };
  const bindDocument = () => {
    if (guardBound) return;
    bindWorkspaceEditAuthority(document, authority);
    guardBound = true;
  };
  const publishAccess = () => {
    if (!currentAccess || retired || disposed || snapshot.reopen) return;
    authority.update({
      ...currentAccess,
      capabilities: {
        canView: currentAccess.capabilities.canView,
        canEdit: currentAccess.capabilities.canEdit && generationReady,
      },
    });
    publish({
      permissionError:
        currentAccess.capabilities.canEdit && !generationReady
          ? 'Connecting to verify this file. Editing will be available when sync is ready.'
          : null,
      accessPending: false,
    });
  };
  const exposeHydrated = () => {
    if (disposed || retired || (legacyRealtime && !legacyViewVerified)) return;
    void document.whenHydrated().then(
      () => {
        if (!disposed && !retired && (!legacyRealtime || legacyViewVerified)) {
          bindDocument();
          publish({ hydrated: true });
        }
      },
      () => undefined,
    );
  };
  const retire = (sessionEnded = false, classifyViewLoss = true) => {
    if (disposed || retired) return;
    const establishedViewLost =
      classifyViewLoss &&
      snapshot.hydrated &&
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
    detachResourceObservers();
    void stopClient().catch((error: unknown) => onError?.(error));
    publish({
      hydrated: false,
      failure: sessionEnded
        ? null
        : {
            error: establishedViewLost
              ? new WorkspaceViewRevokedError()
              : new WorkspaceAccessDeniedError(),
            retry: null,
          },
    });
  };
  const pauseEditing = () =>
    authority.update({
      capabilities: { canView: true, canEdit: false },
      authorizationVersion: authority.getSnapshot().authorizationVersion,
    });
  const refreshAccess = async (reason?: WorkspaceAccessRefreshReason) => {
    if (disposed || retired || !readAccess) return;
    if (
      legacyRealtime &&
      typeof reason === 'object' &&
      (reason.access === 'owner' || reason.access === 'editor')
    ) {
      // Cap1's sharing read only selects room authority. The current room grant
      // is published by the client after its socket and generation fences.
      // This no-read hint must not supersede an independent resource recheck.
      return;
    }
    const epoch = ++refreshEpoch;
    devTrace('workspace.access-refresh-start', () => ({
      documentId,
      epoch,
      reason:
        typeof reason === 'object' ? reason.kind : (reason ?? 'access-change'),
    }));
    const keepOfflineEdit =
      reason === 'reconnect' &&
      generationReady &&
      authority.getSnapshot().status === 'edit';
    if (!keepOfflineEdit) {
      pauseEditing();
      if (!snapshot.accessPending) publish({ accessPending: true });
    }
    try {
      const access = await readAccess();
      if (disposed || retired || epoch !== refreshEpoch) return;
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
      devTrace('workspace.access-refresh-resolved', () => ({
        documentId,
        epoch,
        canEdit: access.capabilities.canEdit,
        status: authority.getSnapshot().status,
      }));
    } catch (error) {
      if (disposed || retired || epoch !== refreshEpoch) return;
      const status =
        error && typeof error === 'object' && 'status' in error
          ? error.status
          : null;
      devTrace('workspace.access-refresh-failed', () => ({
        documentId,
        epoch,
        status: typeof status === 'number' ? status : null,
      }));
      if (status === 401 || status === 403 || status === 404) {
        retire(false, status !== 401);
        return;
      }
      publish({
        permissionError: keepOfflineEdit
          ? 'Offline changes cannot sync until access is checked.'
          : 'Access could not be checked. Editing is paused.',
        accessPending: false,
      });
      throw error;
    }
  };
  const requestReopen = (
    nextFormat: WorkspaceBackend,
    load?: CompactSnapshotLoad,
  ) => {
    if (disposed || retired || snapshot.reopen) return;
    rememberDocumentFormat(openingKey, nextFormat);
    if (load) compactHandoffs.set(handoffKey, { load });
    // Nothing more may be written to a copy that is about to be replaced.
    authority.update({
      capabilities: {
        canView: currentAccess?.capabilities.canView ?? true,
        canEdit: false,
      },
      authorizationVersion: authority.getSnapshot().authorizationVersion,
    });
    publish({ reopen: true });
  };
  const onRoomAccess = (
    access: 'owner' | 'editor' | 'commenter' | 'viewer',
  ) => {
    if (!legacyRealtime || disposed || retired) return;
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
  };
  sessionHandlers.refreshAccess = refreshAccess;
  sessionHandlers.reopen = requestReopen;
  sessionHandlers.onRoomAccess = onRoomAccess;
  try {
    const head = session
      ? compactHead!
      : createWorkspaceHeadController(documentId);
    unpublishHead = workspaceHeadRegistry.publish(documentId, head.store);
    if (!document.isAwaitingAuthority()) bindDocument();
    publishAccess();
    if (earlyRoomAccess) onRoomAccess(earlyRoomAccess);
    client = session
      ? session.client
      : (props.createClient ?? createWorkspaceRealtimeClient)({
          document,
          roomId: props.roomId,
          endpoint: props.endpoint,
          webSocketProtocols: props.webSocketProtocols,
          head,
          reauthorizeWebSocketProtocols: props.reauthorizeWebSocketProtocols,
          fetch: props.fetchDocument,
          currentUserId: props.currentUserId,
          refreshAccess,
          onRoomAccess,
          onCompactDocument: () => requestReopen('compact'),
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
          whenImagesPublished: sync?.whenImagesPublished
            ? () => sync.whenImagesPublished!(documentId)
            : undefined,
          retireCoveredUpdates: sync?.retireCoveredUpdates
            ? (state) => sync.retireCoveredUpdates!(document, state)
            : undefined,
        });
    const ownedClient = client;
    const connection = {
      retry: () => {
        clientStarted = true;
        void ownedClient
          .retryConnection()
          .catch((error: unknown) => onError?.(error));
      },
    };
    const fail = (error: unknown) => {
      if (disposed || retired) return;
      const resolved =
        error instanceof Error
          ? error
          : new Error('Could not open workspace.', { cause: error });
      publish({
        failure: {
          error: resolved,
          retry:
            resolved instanceof WorkspaceProtocolRetiredError
              ? null
              : retryAuthority,
        },
      });
      onError?.(error);
    };
    const observeAuthority = () => {
      detachAuthority?.();
      detachAuthority = hydrateFromAuthority(document, head.store, fail);
    };
    const retryAuthority = () => {
      if (disposed || retired) return;
      publish({ failure: null });
      if (!document.isAwaitingAuthority()) {
        exposeHydrated();
        return;
      }
      connection.retry();
      observeAuthority();
    };
    detachHead = head.store.subscribe(() => {
      const state = head.store.getSnapshot();
      if (state.connectivity === 'revoked') {
        retire(state.syncFailure === 'session-ended');
        return;
      }
      if (!generationReady && state.generation !== null) {
        generationReady = true;
        publishAccess();
      }
    });
    detachChanges = subscribeAccessChanges?.((reason) => {
      if (disposed || retired) return;
      if (legacyRealtime && reason !== 'reconnect' && clientStarted) {
        // A cap1 marker selects room authority; it cannot reauthorize an
        // invalidated grant. Require a fresh authenticated room admission.
        ++refreshEpoch;
        pauseEditing();
        void ownedClient
          .retryConnection({ refreshAdmission: true })
          .catch(onError ?? (() => {}));
      } else void refreshAccess(reason).catch(onError ?? (() => {}));
    });
    observeAuthority();
    exposeHydrated();
    let connecting = false;
    const connect = () => {
      if (disposed || retired || connecting) return;
      connecting = true;
      clientStarted = true;
      void (session ? session.connect() : ownedClient.start()).catch(
        (error: unknown) => {
          connecting = false;
          if (!disposed) onError?.(error);
        },
      );
    };
    let connectionAttached = false;
    return {
      document,
      head,
      client: ownedClient,
      connection,
      authority,
      fetchDocument: props.fetchDocument,
      refreshAccess,
      connect() {
        if (disposed || retired || connectionAttached) return;
        connectionAttached = true;
        // Document sync seeds and uploads Yjs updates; a compact document's
        // batches travel on its own socket (images still gate them).
        if (sync && !session)
          detachSync = sync.ensureConnected(document, connect);
        else connect();
      },
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async dispose() {
        if (disposed) return;
        disposed = true;
        abandonOpening(openingKey);
        ++refreshEpoch;
        authority.update({
          capabilities: { canView: false, canEdit: false },
          authorizationVersion: authority.getSnapshot().authorizationVersion,
        });
        bindDocument();
        detachResourceObservers();
        try {
          await awaitWorkspaceActionsIdle(document);
          unpublishHead?.();
          // A successor opening from a handed-off snapshot keeps this copy's
          // last unanswered batches (same generation only).
          const handoff = session ? compactHandoffs.get(handoffKey) : undefined;
          if (handoff?.load.sameGeneration)
            handoff.load = {
              ...handoff.load,
              pending: session!.pendingBatches(),
            };
          await stopClient();
        } finally {
          releaseWorkspaceCollaboration(document);
          await document.destroy();
          props.releaseOrigin?.();
          listeners.clear();
        }
      },
    };
  } catch (error) {
    detachResourceObservers();
    unpublishHead?.();
    await stopClient();
    releaseWorkspaceCollaboration(document);
    await document.destroy();
    props.releaseOrigin?.();
    throw error;
  }
}

function ResourceView({
  resource,
  documentId,
  failed,
  fallback,
  offline,
  children,
  retryOpening,
  retain,
}: WorkspaceRealtimeProviderProps & {
  resource: OpenResource;
  retryOpening(): void;
  retain(): (() => void) | undefined;
}) {
  const snapshot = useSyncExternalStore(
    resource.subscribe,
    resource.getSnapshot,
    resource.getSnapshot,
  );
  const status = (
    <WorkspacePermissionStatus
      authority={resource.authority}
      permissionError={snapshot.permissionError}
      accessPending={snapshot.accessPending}
      documentId={documentId}
    />
  );
  // Being replaced (the provider remounts onto the reopened document).
  if (snapshot.reopen) return fallback ?? null;
  if (snapshot.failure) {
    const { error } = snapshot.failure;
    const retry =
      error instanceof WorkspaceAccessDeniedError
        ? retryOpening
        : snapshot.failure.retry;
    return (
      <>
        {failed ? (
          failed(error, retry)
        ) : (
          <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
            <InlineNotice
              appearance='surface'
              severity='error'
              action={
                retry
                  ? { label: 'Retry connection', onClick: retry }
                  : undefined
              }
            >
              {workspaceOpenErrorMessage(error)}
            </InlineNotice>
          </main>
        )}
        {status}
      </>
    );
  }
  if (!snapshot.hydrated)
    return (
      <AwaitingAuthorityFallback
        documentId={documentId}
        failed={failed}
        awaiting={{
          head: resource.head.store,
          retry: resource.connection.retry,
        }}
        fallback={fallback ?? null}
        offline={offline}
      />
    );
  return (
    <WorkspaceDocProvider value={resource.document}>
      <WorkspaceHeadProvider value={resource.head.store}>
        <WorkspaceConnectionProvider value={resource.connection}>
          <ResourceTransportContext
            value={{
              document: resource.document,
              fetch: resource.fetchDocument,
            }}
          >
            {status}
            <RetainWorkspaceDocumentContext
              value={{ document: resource.document, retain }}
            >
              {children}
            </RetainWorkspaceDocumentContext>
          </ResourceTransportContext>
        </WorkspaceConnectionProvider>
      </WorkspaceHeadProvider>
    </WorkspaceDocProvider>
  );
}

function WorkspaceRealtimeDocumentProvider({
  lifecycle,
  retryOpening,
  ...props
}: WorkspaceRealtimeProviderProps & {
  lifecycle: DocumentLifecycle;
  retryOpening(): void;
}) {
  const sync = useDocumentSync();
  const [resource, setResource] = useState<{
    opened: OpenResource;
    retain(): (() => void) | undefined;
  } | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  useMountEffect(() => {
    let cancelled = false;
    let opening: Promise<OpenResource> | undefined;
    let key: string | undefined;
    let originTransferred = false;
    let drained = false;
    let acquiredProps = props;
    let stopReopenWatch = () => {};
    const drain = () => {
      if (!drained && key && opening) {
        drained = true;
        void lifecycle.drain(key, opening);
      }
    };
    void (async () => {
      // A file still being filled (a web import) opens once it is filled;
      // until then this view shows its fallback, as while the file loads.
      try {
        await awaitWorkspaceFill(props.documentId);
      } catch (error) {
        if (!cancelled)
          setFailure(
            error instanceof Error
              ? error
              : new Error('Could not open workspace.', { cause: error }),
          );
        return;
      }
      if (cancelled) return;
      try {
        acquiredProps = {
          ...props,
          ...props.resolveDocumentConfiguration?.(props.documentId),
          children: props.children,
        };
        const access = await acquiredProps
          .readAccess?.()
          .catch((error: unknown) => {
            const status =
              error && typeof error === 'object' && 'status' in error
                ? error.status
                : null;
            if (status === 401 || status === 403 || status === 404)
              throw new WorkspaceAccessDeniedError();
            throw error;
          });
        if (cancelled) {
          acquiredProps.releaseOrigin?.();
          return;
        }
        if (access && !('kind' in access) && !access.capabilities.canView)
          throw new WorkspaceAccessDeniedError();
        // Canonical connection ownership retains the origin identity even when cap1 keeps its historical IDB cache.
        key = workspaceDbName(props.documentId, acquiredProps.cacheKey);
        opening = lifecycle.open(key, (signal) => {
          originTransferred = true;
          return openHostedWorkspaceResource(
            acquiredProps,
            sync,
            access,
            signal,
          );
        });
        const opened = await opening;
        if (!originTransferred) {
          if (acquiredProps.fetchDocument !== opened.fetchDocument)
            acquiredProps.releaseOrigin?.();
          if (!cancelled) {
            // A retained canvas owns this resource's authority. Recheck through
            // its captured origin and epoch fence instead of discarding a new
            // borrower's answer or publishing one that a newer check superseded.
            await opened.refreshAccess('reconnect').catch((error: unknown) => {
              props.onError?.(error);
            });
          }
        }
        if (cancelled) drain();
        else {
          const ownedOpening = opening;
          const ownedKey = key;
          setResource({
            opened,
            retain: () => lifecycle.retain(ownedKey, ownedOpening),
          });
          // Reopened in the other format, or from a newer compact snapshot:
          // the lifecycle retired this resource; remount onto its successor.
          const remountOnReopen = () => {
            if (!opened.getSnapshot().reopen || cancelled) return;
            stopWatchingReopen();
            retryOpening();
          };
          const stopWatchingReopen = opened.subscribe(remountOnReopen);
          stopReopenWatch = stopWatchingReopen;
          remountOnReopen();
        }
      } catch (error) {
        if (!originTransferred) acquiredProps.releaseOrigin?.();
        if (!cancelled) {
          setFailure(
            error instanceof Error
              ? error
              : new Error('Could not open workspace.', { cause: error }),
          );
          props.onError?.(error);
        }
      }
    })();
    return () => {
      cancelled = true;
      stopReopenWatch();
      drain();
    };
  });
  if (failure) {
    const retry =
      failure instanceof WorkspaceProtocolRetiredError ? null : retryOpening;
    return props.failed ? (
      props.failed(failure, retry)
    ) : (
      <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
        <InlineNotice
          appearance='surface'
          severity='error'
          action={
            retry ? { label: 'Retry connection', onClick: retry } : undefined
          }
        >
          {workspaceOpenErrorMessage(failure)}
        </InlineNotice>
      </main>
    );
  }
  return resource ? (
    <ResourceView
      {...props}
      resource={resource.opened}
      retain={resource.retain}
      retryOpening={retryOpening}
    />
  ) : (
    (props.fallback ?? null)
  );
}

/** Main and side views borrow one canonical resource under the same captured acquisition identity. */
export function WorkspaceRealtimeProvider(
  props: WorkspaceRealtimeProviderProps,
) {
  const inherited = use(RealtimeContext);
  const [ownedLifecycle] = useState(createDocumentLifecycle);
  const lifecycle = inherited?.lifecycle ?? ownedLifecycle;
  const [attempt, setAttempt] = useState(0);
  return (
    <RealtimeContext value={{ lifecycle, configuration: props }}>
      <WorkspaceRealtimeDocumentProvider
        key={JSON.stringify([props.documentId, props.cacheKey, attempt])}
        {...props}
        lifecycle={lifecycle}
        retryOpening={() => setAttempt((value) => value + 1)}
      />
    </RealtimeContext>
  );
}
