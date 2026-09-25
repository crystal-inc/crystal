import { useState, type ReactNode } from 'react';
import { WorkspaceDoc, type WorkspaceDocumentSnapshot } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import {
  WorkspaceDocProvider,
  WorkspaceHeadProvider,
} from './WorkspaceDocContext';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeClient,
  type WorkspaceRealtimeClientOptions,
} from './workspaceRealtimeClient';
import {
  createWorkspaceHeadController,
  type WorkspaceHeadController,
} from './workspaceHead';
import { workspaceHeadRegistry } from './workspaceHeadRegistry';

export type WorkspaceRealtimeOpenDocument = (input: {
  workspaceId: string;
}) => Promise<WorkspaceDoc>;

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
  readonly failed?: (error: Error, retry: () => void) => ReactNode;
  readonly openDocument?: WorkspaceRealtimeOpenDocument;
  readonly prepareDocument?: (
    snapshot: WorkspaceDocumentSnapshot,
  ) => Promise<void>;
  readonly createClient?: WorkspaceRealtimeProviderClientFactory;
  readonly onError?: (error: unknown) => void;
  readonly reauthorizeWebSocketProtocols?: WorkspaceRealtimeClientOptions['reauthorizeWebSocketProtocols'];
}

type OpenResource = Readonly<{
  document: WorkspaceDoc;
  head: WorkspaceHeadController;
  client: WorkspaceRealtimeClient;
  /** Retracts this document's head from the application-lifetime registry. */
  unpublishHead: () => void;
}>;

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
  openDocument = WorkspaceDoc.open,
  createClient = createWorkspaceRealtimeClient,
  prepareDocument,
  retryOpening,
  onError,
  reauthorizeWebSocketProtocols,
}: WorkspaceRealtimeProviderProps & {
  readonly lifecycle: DocumentLifecycle;
  readonly retryOpening: () => void;
}) {
  const [resource, setResource] = useState<OpenResource | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);

  useMountEffect(() => {
    let cancelled = false;
    const opening = lifecycle.open(async () => {
      const document = await openDocument({ workspaceId: documentId });
      let unpublishHead: (() => void) | undefined;
      try {
        await prepareDocument?.(document.captureSnapshot());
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
        });
        return Object.freeze({ document, head, client, unpublishHead });
      } catch (error) {
        unpublishHead?.();
        await document.destroy();
        throw error;
      }
    });

    void opening
      .then((opened) => {
        if (cancelled) return;
        setResource(opened);
        void opened.client.start().catch((error: unknown) => {
          if (!cancelled) onError?.(error);
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFailure(
            error instanceof Error
              ? error
              : new Error('Could not open this workspace.'),
          );
          onError?.(error);
        }
      });

    return () => {
      cancelled = true;
      void lifecycle.drain(opening);
    };
  });

  if (failure) {
    if (failed) return failed(failure, retryOpening);
    return (
      <main className='min-h-screen bg-bg flex flex-col gap-4 items-center justify-center'>
        <p role='alert'>{failure.message}</p>
        <button type='button' onClick={retryOpening}>
          Retry connection
        </button>
      </main>
    );
  }
  if (!resource) return fallback;
  return (
    <WorkspaceDocProvider value={resource.document}>
      <WorkspaceHeadProvider value={resource.head.store}>
        {children}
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
