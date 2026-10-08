import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { WorkspaceDoc, type WorkspaceDocOptions } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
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
} from './workspaceRealtimeClient';
import {
  createWorkspaceHeadController,
  type WorkspaceHeadController,
  type WorkspaceHeadStore,
} from './workspaceHead';
import { workspaceHeadRegistry } from './workspaceHeadRegistry';
import { workspaceOpenErrorMessage } from './workspaceOpenErrorMessage';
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
      <InlineNotice appearance='surface'
        severity='warning'
        action={{ label: 'Retry connection', onClick: awaiting.retry }}
      >
        Can&apos;t reach the server. Still trying to open this workspace…
      </InlineNotice>
    </main>
  );
}

interface DocumentLifecycle {
  open(factory: () => Promise<OpenResource>): Promise<OpenResource>;
  drain(opening: Promise<OpenResource>): Promise<void>;
}

function createDocumentLifecycle(): DocumentLifecycle {
  let barrier = Promise.resolve();
  return Object.freeze({
    open(factory: () => Promise<OpenResource>) {
      return barrier.then(factory);
    },
    drain(opening: Promise<OpenResource>) {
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
          await resource.document.destroy();
        }
      };
      barrier = barrier.then(dispose, dispose).catch(() => undefined);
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

  useMountEffect(() => {
    let cancelled = false;
    let detachSync: (() => void) | undefined;
    let detachAuthority: (() => void) | undefined;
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
    const opening = lifecycle.open(async () => {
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

    void opening
      .then((opened) => {
        if (cancelled) return;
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
        opened.document.whenHydrated().then(
          () => {
            if (!cancelled) setResource(opened);
          },
          () => undefined,
        );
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
      detachAuthority?.();
      detachSync?.();
      void lifecycle.drain(opening);
    };
  });

  if (failure) {
    if (failed)
      return failed(failure.error, failure.retryable ? retryOpening : null);
    return (
      <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
        <InlineNotice appearance='surface'
          severity='error'
          action={
            failure.retryable
              ? { label: 'Retry connection', onClick: retryOpening }
              : undefined
          }
        >
          {workspaceOpenErrorMessage(failure.error)}
        </InlineNotice>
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
