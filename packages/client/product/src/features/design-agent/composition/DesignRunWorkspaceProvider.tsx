import {
  createDesignRunComposer,
  type DesignRunComposerV2,
} from '../ui/designRunComposer';
import {
  createContext,
  useEffect,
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
} from '../runtime/designRunSession';
import type { DesignRunPanelProps } from '../ui/DesignRunPanel';
import type { DesignRunStartInputV2 } from '../ui/types';
import {
  createDesignRunLaunchQueue,
  type DesignRunLaunchQueueV2,
} from '../runtime/designRunLaunchQueue';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { publishCurrentDesignRunPanel } from '../ui/currentDesignRunPanel';

export type DesignRunWorkspaceUiSnapshotV2 = Readonly<
  Pick<
    DesignRunPanelProps,
    | 'startReadiness'
    | 'onRetryStartPolicy'
    | 'allowedCommands'
    | 'evidence'
    | 'review'
    | 'reviewArtifacts'
    | 'reviewState'
    | 'onRetryReview'
    | 'previewState'
    | 'onPreviewPresented'
    | 'onPreviewFailed'
    | 'checkpointPresentation'
    | 'onCheckpointPresented'
    | 'startOptions'
    | 'canonicalSyncStatus'
  >
>;

export interface DesignRunWorkspaceBindingV2 {
  readonly composer?: DesignRunComposerV2;
  getSnapshot(): DesignRunWorkspaceUiSnapshotV2;
  subscribe(listener: () => void): () => void;
  start(input: DesignRunStartInputV2): boolean | Promise<boolean>;
}

/**
 * Authenticated application composition supplies this runtime. There is no
 * browser/in-process substitute: a missing runtime leaves design generation
 * unavailable with an explicit message in the editor.
 */
export interface DesignRunProductRuntimeV2 {
  disposeApplication(): Promise<void>;
  readonly registry: DesignRunSessionRegistryV2;
  bindDocument(
    scope: DesignRunDocumentScopeV2,
    session: DesignRunSessionV2,
  ): DesignRunWorkspaceBindingV2;
}

const DesignRunApplicationContext =
  createContext<DesignRunProductRuntimeV2 | null>(null);
export type DesignRunWorkspacePanelV2 = DesignRunPanelProps & {
  composer: DesignRunComposerV2;
  launchRequested: boolean;
  getSnapshot(): DesignRunWorkspaceUiSnapshotV2;
};
type WorkspacePanel = DesignRunWorkspacePanelV2;
const DesignRunWorkspaceContext = createContext<WorkspacePanel | null>(null);
const DesignRunLaunchContext = createContext<DesignRunLaunchQueueV2 | null>(
  null,
);
const noSubscription = () => () => undefined;
const noAuthSnapshot = () => null;
export function useDesignRunLaunchQueue() {
  return useContext(DesignRunLaunchContext);
}

export function DesignRunApplicationProvider({
  runtime,
  authSession,
  children,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2 | null;
  authSession?: BrowserAuthSession;
  children: ReactNode;
}>) {
  const auth = useSyncExternalStore(
    authSession?.subscribe ?? noSubscription,
    authSession?.getSnapshot ?? noAuthSnapshot,
    authSession?.getSnapshot ?? noAuthSnapshot,
  );
  const identity =
    auth?.status === 'authenticated'
      ? JSON.stringify([auth.principal.userId, auth.principal.sessionId])
      : 'unavailable';
  return (
    <DesignRunApplicationBoundary
      key={identity}
      runtime={runtime}
      authSession={authSession}
      identity={identity}
    >
      {children}
    </DesignRunApplicationBoundary>
  );
}
function DesignRunApplicationBoundary({
  runtime,
  authSession,
  identity,
  children,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2 | null;
  authSession?: BrowserAuthSession;
  identity: string;
  children: ReactNode;
}>) {
  const [launches] = useState(() =>
    createDesignRunLaunchQueue(() => {
      if (!authSession) return true;
      const auth = authSession.getSnapshot();
      return (
        auth.status === 'authenticated' &&
        JSON.stringify([auth.principal.userId, auth.principal.sessionId]) ===
          identity
      );
    }),
  );
  return (
    <DesignRunApplicationContext value={runtime}>
      <DesignRunLaunchContext value={runtime ? launches : null}>
        {children}
      </DesignRunLaunchContext>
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
  const launches = useContext(DesignRunLaunchContext);
  const [restoreReady, setRestoreReady] = useState(false);
  const [launchRequested] = useState(
    () => !!launches?.peek({ workspaceId, documentId }),
  );
  const [{ session, binding, composer }] = useState(() => {
    const scope = Object.freeze({ workspaceId, documentId });
    const documentSession = runtime.registry.forDocument(scope);
    const binding = runtime.bindDocument(scope, documentSession);
    return Object.freeze({
      session: documentSession,
      binding,
      composer:
        binding.composer ??
        createDesignRunComposer({
          session: documentSession,
          context: binding.getSnapshot,
          start: binding.start,
        }),
    });
  });
  const snapshot = useSyncExternalStore(
    binding.subscribe,
    binding.getSnapshot,
    binding.getSnapshot,
  );

  useMountEffect(() => {
    // Each effect lifetime owns a distinct lease. A late acquire from the
    // previous lifetime must never release a replayed mount's active canvas.
    const viewId = `workspace:${workspaceId}:${documentId}:${crypto.randomUUID()}`;
    let released = false;
    void session
      .acquireView(viewId)
      .then(async () => {
        if (released) {
          session.disposeView(viewId);
          return;
        }
        await session.restore();
        if (!released) setRestoreReady(true);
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

  useEffect(() => {
    const scope = { workspaceId, documentId };
    const launch = launches?.peek(scope);
    if (!launch) return;
    if (!launch.transferred) {
      launch.transferred = true;
      composer.updateDraft({ prompt: launch.prompt });
    }
    if (!restoreReady || snapshot.startReadiness.status !== 'READY') return;
    // Consume before asking the existing controller: a rejection stays editable,
    // while remounts and status notifications cannot submit a second request.
    if (composer.getSnapshot().draft.prompt !== launch.prompt) {
      launches?.consume(scope);
      return;
    }
    if (session.getState().phase !== 'IDLE') return;
    if (launches?.consume(scope)) void composer.submit();
  }, [
    launches,
    workspaceId,
    documentId,
    composer,
    session,
    restoreReady,
    snapshot.startReadiness.status,
  ]);

  const panel = Object.freeze({
    launchRequested,
    session,
    composer,
    getSnapshot: binding.getSnapshot,
    ...snapshot,
    onStart: (input: DesignRunStartInputV2) => binding.start(input),
  });
  // Surfaces outside this tree (the devtools shell) read the same panel.
  useEffect(() => {
    publishCurrentDesignRunPanel(panel);
    return () => publishCurrentDesignRunPanel(null);
  }, [panel]);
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

export function useDesignRunWorkspacePanel(): WorkspacePanel | null {
  return useContext(DesignRunWorkspaceContext);
}
