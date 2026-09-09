import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  DesignRunDocumentScopeV2,
  DesignRunSessionRegistryV2,
  DesignRunSessionV2,
} from './designRunSession';
import type { DesignRunPanelProps } from './ui/DesignRunPanel';
import type { DesignRunStartInputV2 } from './ui/types';

export type DesignRunWorkspaceUiSnapshotV2 = Readonly<
  Pick<
    DesignRunPanelProps,
    | 'allowedCommands'
    | 'evidence'
    | 'review'
    | 'reviewArtifacts'
    | 'startOptions'
    | 'canonicalSyncStatus'
  >
>;

export interface DesignRunWorkspaceBindingV2 {
  getSnapshot(): DesignRunWorkspaceUiSnapshotV2;
  subscribe(listener: () => void): () => void;
  start(input: DesignRunStartInputV2): boolean | Promise<boolean>;
}

/**
 * Authenticated application composition supplies this runtime. There is no
 * browser/in-process substitute: a missing runtime leaves design generation
 * unavailable while ordinary chat continues to work.
 */
export interface DesignRunProductRuntimeV2 {
  readonly registry: DesignRunSessionRegistryV2;
  bindDocument(
    scope: DesignRunDocumentScopeV2,
    session: DesignRunSessionV2,
  ): DesignRunWorkspaceBindingV2;
}

const DesignRunApplicationContext =
  createContext<DesignRunProductRuntimeV2 | null>(null);
const DesignRunWorkspaceContext = createContext<DesignRunPanelProps | null>(
  null,
);

export function DesignRunApplicationProvider({
  runtime,
  children,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2 | null;
  children: ReactNode;
}>) {
  return (
    <DesignRunApplicationContext value={runtime}>
      {children}
    </DesignRunApplicationContext>
  );
}

function ActiveDesignRunWorkspaceProvider({
  runtime,
  workspaceId,
  documentId,
  children,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2;
  workspaceId: string;
  documentId: string;
  children: ReactNode;
}>) {
  const [{ session, binding, viewId }] = useState(() => {
    const scope = Object.freeze({ workspaceId, documentId });
    const documentSession = runtime.registry.forDocument(scope);
    return Object.freeze({
      session: documentSession,
      binding: runtime.bindDocument(scope, documentSession),
      viewId: `workspace:${workspaceId}:${documentId}:${crypto.randomUUID()}`,
    });
  });
  const snapshot = useSyncExternalStore(
    binding.subscribe,
    binding.getSnapshot,
    binding.getSnapshot,
  );

  useMountEffect(() => {
    let released = false;
    void session
      .acquireView(viewId)
      .then(async () => {
        if (released) {
          session.disposeView(viewId);
          return;
        }
        await session.restore();
      })
      .catch(() => {
        // Session state exposes the typed failure. Mount lifetime never turns a
        // failed restore into a second local authority or an unhandled promise.
      });
    return () => {
      released = true;
      session.disposeView(viewId);
    };
  });

  const panel = Object.freeze({
    session,
    ...snapshot,
    onStart: (input: DesignRunStartInputV2) => binding.start(input),
  });
  return (
    <DesignRunWorkspaceContext value={panel}>
      {children}
    </DesignRunWorkspaceContext>
  );
}

export function DesignRunWorkspaceProvider({
  workspaceId,
  documentId,
  children,
}: Readonly<{
  workspaceId: string;
  documentId: string;
  children: ReactNode;
}>) {
  const runtime = useContext(DesignRunApplicationContext);
  if (runtime === null) {
    return (
      <DesignRunWorkspaceContext value={null}>
        {children}
      </DesignRunWorkspaceContext>
    );
  }
  return (
    <ActiveDesignRunWorkspaceProvider
      runtime={runtime}
      workspaceId={workspaceId}
      documentId={documentId}
    >
      {children}
    </ActiveDesignRunWorkspaceProvider>
  );
}

export function useDesignRunWorkspacePanel(): DesignRunPanelProps | null {
  return useContext(DesignRunWorkspaceContext);
}
