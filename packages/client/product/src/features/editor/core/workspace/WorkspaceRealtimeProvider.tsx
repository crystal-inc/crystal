import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { WorkspaceDoc, type WorkspaceDocOptions } from '@repo/workspace';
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
import { workspaceHeadRegistry } from './workspaceHeadRegistry';
import { awaitWorkspaceActionsIdle } from './workspaceActions';
import { useDocumentSync } from './documentSync/DocumentSyncProvider';
import {
  hydrateFromAuthority,
  WorkspaceProtocolRetiredError,
} from './hydrateFromAuthority';

export type WorkspaceRealtimeOpenDocument = (input: {
  workspaceId: string;
  onFreshDocument?: WorkspaceDocOptions['onFreshDocument'];
}) => Promise<WorkspaceDoc>;

const awaitAuthority = async () => 'await-authority' as const;

export type WorkspaceRealtimeProviderClientFactory = (
  options: WorkspaceRealtimeClientOptions,
) => WorkspaceRealtimeClient;

export interface WorkspaceRealtimeProviderProps {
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
  disconnectSync: () => void;
  connect: () => void;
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
        Can&apos;t reach the server. Still trying to open this workspace…
      </p>
      <button type='button' onClick={awaiting.retry}>
        Retry connection
      </button>
    </main>
  );
}

interface DocumentLifecycle {
  open(id: string, factory: () => Promise<OpenResource>): Promise<OpenResource>;
  drain(id: string, opening: Promise<OpenResource>): Promise<void>;
}

function createDocumentLifecycle(): DocumentLifecycle {
  // Canonical owners, not a cache: one acquisition/client/head/sync attachment per
  // live document. Last borrower drains immediately; no new retention policy.
  const owners = new Map<
    string,
    { opening: Promise<OpenResource>; borrowers: number }
  >();
  let barrier = Promise.resolve();
  return {
    open(id, factory) {
      const existing = owners.get(id);
      if (existing) {
        existing.borrowers++;
        return existing.opening;
      }
      const opening = barrier.then(factory);
      owners.set(id, { opening, borrowers: 1 });
      void opening.catch(() => {
        // Retained failure screens must not pin a rejected acquisition generation.
        if (owners.get(id)?.opening === opening) owners.delete(id);
      });
      return opening;
    },
    drain(id, opening) {
      const owner = owners.get(id);
      if (!owner || owner.opening !== opening) return Promise.resolve();
      if (--owner.borrowers > 0) return Promise.resolve();
      owners.delete(id);
      const dispose = async (): Promise<void> => {
        let resource: OpenResource;
        try {
          resource = await opening;
        } catch {
          return;
        }
        try {
          await awaitWorkspaceActionsIdle(resource.document);
          resource.disconnectSync();
          resource.unpublishHead();
          await resource.client.dispose();
        } finally {
          await resource.document.destroy();
        }
      };
      barrier = barrier.then(dispose, dispose).catch(() => undefined);
      return barrier;
    },
  };
}

const RealtimeContext = createContext<{
  lifecycle: DocumentLifecycle;
  configuration: Omit<
    WorkspaceRealtimeProviderProps,
    'documentId' | 'children'
  >;
} | null>(null);

/** Product-lifetime canonical owner, shared by Main routes and retained content leases. */
export function WorkspaceRealtimeScope({
  configuration,
  children,
}: {
  configuration: Omit<
    WorkspaceRealtimeProviderProps,
    'documentId' | 'children'
  >;
  children: ReactNode;
}) {
  const [lifecycle] = useState(createDocumentLifecycle);
  return (
    <RealtimeContext value={{ lifecycle, configuration }}>
      {children}
    </RealtimeContext>
  );
}

/** Additional documents inherit the same authenticated reads and socket policy. */
export function useWorkspaceRealtimeConfiguration() {
  return use(RealtimeContext)?.configuration ?? null;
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
}: WorkspaceRealtimeProviderProps & {
  readonly lifecycle: DocumentLifecycle;
  readonly retryOpening: () => void;
}) {
  const [resource, setResource] = useState<OpenResource | null>(null);
  const [awaiting, setAwaiting] = useState<AwaitingAuthority | null>(null);
  const [failure, setFailure] = useState<Readonly<{
    error: Error;
    retry: (() => void) | null;
  }> | null>(null);
  const sync = useDocumentSync();

  useMountEffect(() => {
    let cancelled = false;
    let detachAuthority: (() => void) | undefined;
    const fail = (error: unknown, retry = retryOpening) => {
      if (cancelled) return;
      setFailure({
        error:
          error instanceof Error
            ? error
            : new Error('Could not open this workspace.'),
        retry: error instanceof WorkspaceProtocolRetiredError ? null : retry,
      });
      onError?.(error);
    };
    const opening = lifecycle.open(documentId, async () => {
      // Only the sync runtime can report a missing document and seed it, so
      // without one a fresh document keeps its local seed.
      const document = await openDocument({
        workspaceId: documentId,
        onFreshDocument: sync ? awaitAuthority : undefined,
      });
      let unpublishHead: (() => void) | undefined;
      try {
        const head = createWorkspaceHeadController(documentId);
        // Publish before the socket starts: anything composed at application
        // lifetime reads the head through the registry, and must observe the
        // real store from the first authoritative frame onwards.
        unpublishHead = workspaceHeadRegistry.publish(documentId, head.store);
        const client = createClient({
          document,
          roomId,
          endpoint,
          webSocketProtocols,
          head,
          reauthorizeWebSocketProtocols,
          fetch: fetchDocument,
          currentUserId,
          enqueueLargeUpdate: sync?.enqueueLargeUpdate,
          waitForPendingUpdates: sync
            ? (signal) => sync.waitForPendingUpdates(documentId, signal)
            : undefined,
        });
        const connection = {
          retry: () => {
            void client.retryConnection().catch((error: unknown) => {
              onError?.(error);
            });
          },
        };
        let connecting = false;
        const connect = () => {
          if (connecting) return;
          connecting = true;
          void client.start().catch((error: unknown) => {
            connecting = false;
            onError?.(error);
          });
        };
        let disconnectSync = () => undefined as void;
        let attached = false;
        const attachConnection = () => {
          if (attached) return;
          attached = true;
          if (sync) disconnectSync = sync.ensureConnected(document, connect);
          else connect();
        };
        return Object.freeze({
          disconnectSync: () => disconnectSync(),
          connect: attachConnection,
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

    void opening
      .then((opened) => {
        if (cancelled) return;
        if (opened.document.isAwaitingAuthority())
          setAwaiting({
            head: opened.head.store,
            retry: opened.connection.retry,
          });
        const observeAuthority = () => {
          detachAuthority?.();
          detachAuthority = hydrateFromAuthority(
            opened.document,
            opened.head.store,
            (error) => fail(error, retryAuthority),
          );
        };
        const retryAuthority = () => {
          if (cancelled) return;
          setFailure(null);
          // A sibling may already have hydrated this canonical document.
          if (!opened.document.isAwaitingAuthority()) return;
          // Reconnect the existing owner; its client resets the failed head
          // before the new observer checks it. Keep leases and pending writes.
          opened.connection.retry();
          observeAuthority();
        };
        observeAuthority();
        opened.connect();
        opened.document.whenHydrated().then(
          () => {
            if (!cancelled) setResource(opened);
          },
          () => undefined,
        );
      })
      .catch(fail);

    return () => {
      cancelled = true;
      detachAuthority?.();
      void lifecycle.drain(documentId, opening);
    };
  });

  if (failure) {
    if (failed) return failed(failure.error, failure.retry);
    return (
      <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
        <p role='alert'>{failure.error.message}</p>
        {failure.retry ? (
          <button type='button' onClick={failure.retry}>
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
          {children}
        </WorkspaceConnectionProvider>
      </WorkspaceHeadProvider>
    </WorkspaceDocProvider>
  );
}

/**
 * An editor-scoped lifecycle owns each canonical document and connection.
 * Nested views borrow that owner; only its final release drains it. The keyed
 * inner boundary keeps mount-only acquisition and serialized route-switch
 * teardown without replacing another still-borrowed document.
 */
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
        key={JSON.stringify([props.documentId, attempt])}
        {...props}
        lifecycle={lifecycle}
        retryOpening={() => setAttempt((value) => value + 1)}
      />
    </RealtimeContext>
  );
}
