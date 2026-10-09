import { lazy, Suspense, useState } from 'react';
import { RouterProvider, useNavigation } from './navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import {
  DashboardPage,
  ProjectPage,
  WorkspaceAppShell,
  WorkspaceTopBar,
} from '@/features/workspace-dashboard';

// Bench/spike screens are code-split out of the main chunk — they're dev
// measurement tools that must still WORK in prod builds (the bench procedure
// runs against a prod build), but regular users should never download them.
const BenchScreen = lazy(() =>
  import('@/features/editor/bench/BenchScreen').then((m) => ({
    default: m.BenchScreen,
  })),
);
const TilingSpikeScreen = lazy(() =>
  import('@/features/editor/spike/TilingSpikeScreen').then((m) => ({
    default: m.TilingSpikeScreen,
  })),
);
const IntegrationSpikeScreen = lazy(() =>
  import('@/features/editor/spike/IntegrationSpikeScreen').then((m) => ({
    default: m.IntegrationSpikeScreen,
  })),
);
const RenderCoreEngineSpikeScreen = lazy(() =>
  import('@/features/editor/spike/RenderCoreEngineSpikeScreen').then((m) => ({
    default: m.RenderCoreEngineSpikeScreen,
  })),
);
const FlipGateSpikeScreen = lazy(() =>
  import('@/features/editor/spike/FlipGateSpikeScreen').then((m) => ({
    default: m.FlipGateSpikeScreen,
  })),
);
// E2E builds still need the scenario launcher that used to live inside the
// removed picker. Keep it on the dashboard composition boundary so `/` can be
// the real Agent screen while normal production bundles eliminate this seam.
//
// `VITE_E2E` is a build-kind boolean statically defined by each app's Vite
// config, so this folds to a constant and Rollup drops the dynamic import from
// every non-E2E bundle. Branching on an app-level build mode NAME instead would
// couple the shared product to one app's config — see the build-kind guard.
const E2EWorkspaceLauncher =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EWorkspaceLauncher').then(
          (module) => ({
            default: module.E2EWorkspaceLauncher,
          }),
        ),
      )
    : null;
// Same build-kind fold as the launcher above. The auth bridge lives beside the auth boundary,
// not behind it: it is how the E2E harness signs a packaged app in, which has to happen while the
// boundary still draws the sign-in screen.
const E2EAuthBridge =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EAuthBridge').then((module) => ({
          default: module.E2EAuthBridge,
        })),
      )
    : null;
import { useMountEffect } from '@repo/shared/react';
import { installEditorDevtools } from '@/features/editor/devtools/installEditorDevtools';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { ApiProvider } from '@/shared/api/ApiProvider';
import {
  RequireWorkspaceCatalog,
  WorkspaceCatalogProvider,
} from '@/features/workspace-catalog';
import {
  RequireWorkspacePreviewRuntime,
  WorkspacePreviewRuntimeProvider,
} from '@/features/workspace-preview';
import { getClientHost } from '@/platform';
import { ConversationProvider } from '@/features/conversations';
import { AgentDiscoveryStartup } from '@/features/ai-agent/lifecycle/AgentDiscoveryStartup';
import { acquireDesignRunApplication } from '@/features/design-agent/composition/designRunApplicationLifecycle';
import { DesignRunApplicationProvider } from '@/features/design-agent/composition/DesignRunWorkspaceProvider';
import { AuthBoundary, AuthServicesProvider } from '@/features/auth';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { useSettingsShortcut } from '@/features/settings/useSettingsShortcut';
import { AuthenticatedOnboardingBoundary } from '@/features/onboarding/AuthenticatedOnboardingBoundary';
import { env } from '@/env';
import {
  WorkspaceRealtimeProvider,
  WorkspaceRealtimeScope,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { restoreWorkspaceCanvasContent } from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { WorkspaceCanvas } from '@/features/editor/ui/editor/components/WorkspaceCanvas';
import { restoreBrowserContent } from '@/features/editor/core/browser/browserContent';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import type {
  ProductAuthService,
  ProductComposition,
  ProductScreens,
} from './composition';
import { assertNeverRoute, type DashboardRoute } from './navigation/routes';

if (import.meta.env.DEV) installEditorDevtools();

function maybeInstallProfilerFeed(): void {
  if (!import.meta.env.DEV) return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('stream')) return;
  const port = params.get('stream') || '8787';
  void import('@/features/editor/devtools/tabs/performance/profilerFeed').then(
    ({ installProfilerFeed }) => installProfilerFeed(port),
  );
}

function workspaceRealtimeEndpoint(apiUrl: string): string {
  const endpoint = new URL('/realtime/workspace', apiUrl);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  return endpoint.toString();
}

function AppRoutes({
  screens,
  auth,
}: {
  screens: ProductScreens;
  auth: ProductAuthService;
}) {
  const { route, navigate } = useNavigation();
  useSettingsShortcut();
  const EditorScreen = screens.editor ?? PrimaryLayout;
  const [documentFetch] = useState(() => createAuthorizedFetch(auth.session));
  // Read when an update arrives, never captured: the session can change under an open editor.
  const currentUserId = () => {
    const snapshot = auth.session.getSnapshot();
    return snapshot.status === 'authenticated'
      ? snapshot.principal.userId
      : null;
  };
  const backToDashboard = () => navigate({ screen: 'dashboard' });

  switch (route.screen) {
    case 'dashboard':
    case 'project':
      return <WorkspaceDashboard route={route} />;
    case 'editor':
      // `key` forces a clean remount when the user navigates to a
      // different workspace — `useBootstrapWorkspace` then runs its
      // mount-effect for the new id without per-effect dependency
      // choreography. The editor opens over the realtime document the server
      // owns, on the session the boundary above has already established.
      return (
        <WorkspaceRealtimeProvider
          key={`${route.workspaceId}:${route.conversationId ?? ''}`}
          documentId={route.workspaceId}
          endpoint={workspaceRealtimeEndpoint(env.VITE_API_URL)}
          webSocketProtocols={auth.session.requireRealtimeProtocols}
          reauthorizeWebSocketProtocols={
            auth.session.reauthorizeRealtimeProtocols
          }
          fetchDocument={documentFetch}
          currentUserId={currentUserId}
          failed={(error, retry) => (
            <EditorFailureScreen
              title='Workspace failed to open'
              message={error.message}
              onBack={backToDashboard}
              action={
                retry
                  ? { label: 'Retry connection', onClick: retry }
                  : undefined
              }
            />
          )}
          offline={(retry) => (
            <EditorFailureScreen
              title="Can't reach the server"
              message='Still trying to open this workspace…'
              onBack={backToDashboard}
              action={{ label: 'Retry connection', onClick: retry }}
            />
          )}
          fallback={
            <main className='min-h-screen bg-bg flex items-center justify-center'>
              <p className='text-title text-foreground-muted' role='status'>
                Opening workspace…
              </p>
            </main>
          }
        >
          <EditorScreen
            workspaceId={route.workspaceId}
            conversationId={route.conversationId}
          />
        </WorkspaceRealtimeProvider>
      );
    case 'bench':
      return (
        <Suspense fallback={null}>
          <BenchScreen key={route.sceneId} sceneId={route.sceneId} />
        </Suspense>
      );
    case 'spike-tiling':
      return (
        <Suspense fallback={null}>
          <TilingSpikeScreen key={route.sceneId} sceneId={route.sceneId} />
        </Suspense>
      );
    case 'spike-integration':
      return (
        <Suspense fallback={null}>
          <IntegrationSpikeScreen />
        </Suspense>
      );
    case 'spike-rendercore-engine':
      return (
        <Suspense fallback={null}>
          <RenderCoreEngineSpikeScreen />
        </Suspense>
      );
    case 'spike-flip-gate':
      return (
        <Suspense fallback={null}>
          <FlipGateSpikeScreen />
        </Suspense>
      );
    case 'sign-in':
    case 'sign-up':
    case 'check-inbox':
    case 'confirm':
    case 'forgot-password':
    case 'reset-password':
      // The product only renders for a visitor the boundary has let through, and for them the
      // auth screens do not exist: the address falls through to the dashboard, drawn in place
      // rather than navigated to, so no history entry is invented on their behalf.
      return <WorkspaceDashboard route={{ screen: 'dashboard' }} />;
    case 'profile':
      return <SettingsScreen section='profile' />;
    case 'settings':
      return (
        <SettingsScreen section={route.section} returnTo={route.returnTo} />
      );
  }

  return assertNeverRoute(route);
}

/** Durable content lives above the keyed Main document and every route. */
function ProductEditorLifetime({
  auth,
  children,
}: {
  auth: ProductAuthService;
  children: React.ReactNode;
}) {
  const [documentFetch] = useState(() => createAuthorizedFetch(auth.session));
  const session = useSession();
  if (session.status !== 'authenticated') return null;
  return (
    <WorkspaceRealtimeScope
      configuration={{
        endpoint: workspaceRealtimeEndpoint(env.VITE_API_URL),
        webSocketProtocols: auth.session.requireRealtimeProtocols,
        reauthorizeWebSocketProtocols:
          auth.session.reauthorizeRealtimeProtocols,
        fetchDocument: documentFetch,
        currentUserId: () => {
          const snapshot = auth.session.getSnapshot();
          return snapshot.status === 'authenticated'
            ? snapshot.principal.userId
            : null;
        },
      }}
    >
      <EditorSpaceProvider
        persistence={{
          ownerId: session.principal.userId,
          content: {
            browser: (tab) =>
              restoreBrowserContent(tab, getClientHost().browser, (request) => (
                <BrowserView request={request} />
              )),
            canvas: (tab) =>
              restoreWorkspaceCanvasContent(tab, (request) => (
                <WorkspaceCanvas request={request} />
              )),
          },
        }}
      >
        {children}
      </EditorSpaceProvider>
    </WorkspaceRealtimeScope>
  );
}

function WorkspaceDashboard({ route }: { route: DashboardRoute }) {
  // Catalog and preview storage are dashboard PRECONDITIONS — every screen
  // below reads them through hooks that require them, so they are stated here
  // rather than in front of the router. An unavailable IndexedDB — private
  // browsing, an exhausted quota — then reports in place of the screens it
  // actually stops, instead of replacing the whole product, editor included.
  // The waiting and failure copy is passed in here because it is dashboard UI:
  // the same gates carry no slots where the editor mounts a side effect on the
  // acquisition rather than a screen.
  return (
    <RequireWorkspaceCatalog
      pending={<p role='status'>Loading workspace catalog…</p>}
      failed={(error) => <p role='alert'>{error.message}</p>}
    >
      <RequireWorkspacePreviewRuntime>
        <ReactProfilerBoundary id='dashboard'>
          <WorkspaceAppShell
            route={route}
            titlebar={<WorkspaceTopBar route={route} />}
          >
            <DashboardRouteContent route={route} />
          </WorkspaceAppShell>
          {E2EWorkspaceLauncher ? (
            <div className='fixed bottom-0 left-0 z-[100]'>
              <Suspense fallback={null}>
                <E2EWorkspaceLauncher />
              </Suspense>
            </div>
          ) : null}
        </ReactProfilerBoundary>
      </RequireWorkspacePreviewRuntime>
    </RequireWorkspaceCatalog>
  );
}

function DashboardRouteContent({ route }: { route: DashboardRoute }) {
  switch (route.screen) {
    case 'dashboard':
      return <DashboardPage />;
    case 'project':
      return <ProjectPage projectId={route.projectId} />;
  }

  return assertNeverRoute(route);
}

interface ProductAppProps {
  composition: ProductComposition;
}

function ProductRuntime({ composition }: ProductAppProps) {
  // DEV-only: when the page URL carries `?stream[=port]`, forward each frame's
  // profiler snapshot to a local collector so it can be watched live. No-op
  // otherwise (and in production).
  useMountEffect(() => {
    maybeInstallProfilerFeed();
  });

  useMountEffect(() => getClientHost().configureViewport(document));

  // The design-agent runtime is acquired for the product's lifetime, bound to
  // the session every composition supplies. A host without the runtime runs
  // without design generation — the editor says so.
  const { auth, designAgent = null } = composition.services;
  useMountEffect(() =>
    designAgent
      ? acquireDesignRunApplication(designAgent, auth.session)
      : undefined,
  );

  const routes = (
    <ReactProfilerBoundary id='route'>
      <AppRoutes screens={composition.screens} auth={auth} />
    </ReactProfilerBoundary>
  );

  // Both providers are non-blocking and cover every route: the dashboard lists and renames
  // workspaces, and the editor names the open one, records its visit and drives
  // its preview bakes. Neither one is allowed to gate a route — the screens that
  // cannot work without them say so themselves (see `WorkspaceDashboard`).
  const product = (
    <ReactProfilerBoundary id='product'>
      <WorkspaceCatalogProvider service={composition.services.workspaceCatalog}>
        <DesignRunApplicationProvider
          runtime={designAgent}
          authSession={auth.session}
        >
          <WorkspacePreviewRuntimeProvider
            service={composition.services.workspacePreview}
          >
            {routes}
          </WorkspacePreviewRuntimeProvider>
        </DesignRunApplicationProvider>
      </WorkspaceCatalogProvider>
    </ReactProfilerBoundary>
  );

  return (
    <RouterProvider>
      {/* The query client sits ABOVE the boundary: the auth screens it draws in
          place of the product read and clear the same cache the product uses,
          so an account change can never leave the previous account's answers
          behind. */}
      <ApiProvider>
        <AuthServicesProvider session={auth.session} api={auth.api}>
          <ConversationProvider service={composition.services.conversations}>
            <AgentDiscoveryStartup />
            <AuthBoundary>
              <AuthenticatedOnboardingBoundary>
                <DocumentSyncProvider
                  session={auth.session}
                  createDocumentSync={composition.services.createDocumentSync}
                >
                  <ProductEditorLifetime auth={auth}>
                    {product}
                  </ProductEditorLifetime>
                </DocumentSyncProvider>
              </AuthenticatedOnboardingBoundary>
            </AuthBoundary>
            {E2EAuthBridge ? (
              <Suspense fallback={null}>
                <E2EAuthBridge />
              </Suspense>
            ) : null}
          </ConversationProvider>
        </AuthServicesProvider>
      </ApiProvider>
      {/* One route-independent profiler shell. It sits outside the product
          boundary so opening the profiler never records the tool itself. */}
      {import.meta.env.DEV ? <EditorDevtools /> : null}
    </RouterProvider>
  );
}

export function ProductApp({ composition }: ProductAppProps) {
  return <ProductRuntime composition={composition} />;
}
