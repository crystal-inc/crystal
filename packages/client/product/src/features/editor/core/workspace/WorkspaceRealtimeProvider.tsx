import { useState, type ReactNode } from 'react';
import { WorkspaceDoc } from '@repo/workspace';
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
  readonly webSocketProtocols: readonly [string, ...string[]];
  readonly children: ReactNode;
  readonly fallback?: ReactNode;
  readonly openDocument?: WorkspaceRealtimeOpenDocument;
  readonly createClient?: WorkspaceRealtimeProviderClientFactory;
  readonly onError?: (error: unknown) => void;
  readonly onAuthenticationRevoked?: () => void;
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
  openDocument = WorkspaceDoc.open,
  createClient = createWorkspaceRealtimeClient,
  onError,
  onAuthenticationRevoked,
}: WorkspaceRealtimeProviderProps & {
  readonly lifecycle: DocumentLifecycle;
}) {
  const [resource, setResource] = useState<OpenResource | null>(null);

  useMountEffect(() => {
    let cancelled = false;
    const opening = lifecycle.open(async () => {
      const document = await openDocument({ workspaceId: documentId });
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
          onAuthenticationRevoked,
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
        if (!cancelled) onError?.(error);
      });

    return () => {
      cancelled = true;
      void lifecycle.drain(opening);
    };
  });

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
  return (
    <WorkspaceRealtimeDocumentProvider
      key={props.documentId}
      {...props}
      lifecycle={lifecycle}
    />
  );
}
