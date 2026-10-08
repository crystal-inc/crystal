import { sha256 } from '@repo/shared';
import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import type { WorkspaceRealtimeProviderProps } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { WorkspaceAccessDeniedError } from '@/features/editor/core/workspace/hydrateFromAuthority';
import { AccessRequestScreen } from '@/features/sharing/ui/AccessRequestScreen';
import { DraftsPage } from '@/features/workspace-dashboard/drafts/DraftsPage';
import { SharedWithMePage } from '@/features/workspace-dashboard/shared-with-me/SharedWithMePage';
import { PersonalCollectionPage } from '@/features/workspace-dashboard/personal/PersonalCollectionPage';
import { TeamPage } from '@/features/teams/ui/TeamPage';
import { InvitationLanding } from '@/features/sharing/invitations/InvitationLanding';
import { lazy, Suspense, useState, type ReactNode } from 'react';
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
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { AgentDiscoveryStartup } from '@/features/agent/queries/AgentDiscoveryStartup';
import { AuthBoundary, AuthServicesProvider } from '@/features/auth';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { useSettingsShortcut } from '@/features/settings/useSettingsShortcut';
import { AuthenticatedOnboardingBoundary } from '@/features/onboarding/AuthenticatedOnboardingBoundary';
import { env } from '@/env';
import { WorkspaceRealtimeProvider } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import {
  createResourceLinkContext,
  createResourceOriginTransport,
} from '@/features/workspace-catalog/resourceLinkContext';
import type { BrowserAuthSession } from '@/features/auth/authSession';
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

function EditorOrigin({
  workspaceId,
  linkId,
  session,
  children,
}: {
  workspaceId: string;
  linkId?: string;
  session: BrowserAuthSession;
  children(
    origin: ReturnType<typeof createResourceOriginTransport> &
      Pick<
        WorkspaceRealtimeProviderProps,
        'readAccess' | 'subscribeAccessChanges' | 'cacheKey'
      >,
  ): ReactNode;
}) {
  const [origin, setOrigin] = useState<
    | (ReturnType<typeof createResourceOriginTransport> &
        Pick<
          WorkspaceRealtimeProviderProps,
          'readAccess' | 'subscribeAccessChanges' | 'cacheKey'
        >)
    | null
  >(null);
  useMountEffect(() => {
    const scope = createHostedCatalogScope({
      baseUrl: env.VITE_API_URL,
      session,
    });
    const links = createResourceLinkContext({ scope });
    if (linkId)
      links.remember(
        new URL(
          `/workspace/${encodeURIComponent(workspaceId)}?${new URLSearchParams({ linkId })}`,
          window.location.href,
        ).href,
      );
    const resource = { kind: 'workspace' as const, id: workspaceId };
    const captured = links.capture(resource);
    const api = createHostedCatalogApi(scope, captured);
    setOrigin({
      ...createResourceOriginTransport(scope, captured),
      cacheKey: sha256(
        JSON.stringify([
          'hosted-workspace-v2',
          captured.endpoint,
          captured.accountId,
          captured.sessionId,
          captured.resource.id,
          captured.linkId ?? null,
        ]),
      ),
      readAccess: async () => {
        try {
          return (await api.sharing.inspect({ resource })).access;
        } catch (error) {
          // Registered sharing denies unmigrated legacy targets as well as V2
          // targets. Only independent authenticated cap1 selects room authority;
          // neither this denial nor the marker grants document access.
          const status =
            error && typeof error === 'object' && 'status' in error
              ? error.status
              : undefined;
          if (status !== 403 && status !== 404 && status !== 501) throw error;
          const response = await scope.fetch(
            new URL('/rpc/catalog/bootstrap', scope.endpoint),
            { method: 'POST' },
          );
          scope.assertActive();
          if (!response.ok)
            throw Object.assign(
              new Error('Could not verify server catalog capability'),
              { status: response.status },
            );
          const raw: unknown = await response.json();
          scope.assertActive();
          if (
            !raw ||
            typeof raw !== 'object' ||
            !('capabilities' in raw) ||
            !raw.capabilities ||
            typeof raw.capabilities !== 'object' ||
            !('catalog' in raw.capabilities) ||
            raw.capabilities.catalog !== 1
          )
            throw error;
          const bootstrap = decodeHostedCatalogBootstrap(raw);
          if (bootstrap.bootstrapIds.userId !== scope.userId)
            throw new Error(
              'Catalog account does not match the editor session',
            );
          return { kind: 'legacy-realtime' as const };
        }
      },
      subscribeAccessChanges: (refresh) => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let sinceSeq = 0;
        const signal = AbortSignal.any([controller.signal, scope.signal]);
        const connect = async () => {
          try {
            const events = await api.catalog.events({ sinceSeq }, { signal });
            if (signal.aborted) {
              await events.return?.();
              return;
            }
            refresh();
            for await (const event of events) {
              if (signal.aborted) return;
              sinceSeq = event.seq;
              refresh();
            }
          } catch {
            /* The next connection refreshes current permission. */
          } finally {
            if (!signal.aborted)
              timer = setTimeout(() => {
                void connect();
              }, 1000);
          }
        };
        void connect();
        return () => {
          controller.abort();
          clearTimeout(timer);
        };
      },
    });
    return () => {
      setOrigin(null);
      scope.destroy();
    };
  });
  return origin ? children(origin) : null;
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
  // Read when an update arrives, never captured: the session can change under an open editor.
  const currentUserId = () => {
    const snapshot = auth.session.getSnapshot();
    return snapshot.status === 'authenticated'
      ? snapshot.principal.userId
      : null;
  };
  const backToDashboard = () => navigate({ screen: 'dashboard' });

  switch (route.screen) {
    case 'team':
    case 'team-settings':
    case 'drafts':
    case 'shared-with-me':
    case 'favorites':
    case 'resource-trash':
    case 'dashboard':
    case 'project':
      return <WorkspaceDashboard route={route} />;
    case 'invitation':
      return (
        <RequireWorkspaceCatalog
          pending={<p role='status'>Loading invitation…</p>}
          failed={() => (
            <p role='alert'>Invitation could not load. Reload to try again.</p>
          )}
        >
          <InvitationLanding key={route.token} token={route.token} />
        </RequireWorkspaceCatalog>
      );
    case 'editor':
      // `key` forces a clean remount when the user navigates to a
      // different workspace — `useBootstrapWorkspace` then runs its
      // mount-effect for the new id without per-effect dependency
      // choreography. The editor opens over the realtime document the server
      // owns, on the session the boundary above has already established.
      return (
        <EditorOrigin
          key={`${route.workspaceId}:${route.conversationId ?? ''}:${route.linkId ?? ''}`}
          workspaceId={route.workspaceId}
          linkId={route.linkId}
          session={auth.session}
        >
          {(origin) => (
            <WorkspaceRealtimeProvider
              key={`${route.workspaceId}:${route.conversationId ?? ''}`}
              documentId={route.workspaceId}
              endpoint={origin.realtimeEndpoint(
                new URL('/realtime/workspace', env.VITE_API_URL).href,
              )}
              webSocketProtocols={origin.webSocketProtocols}
              reauthorizeWebSocketProtocols={
                origin.reauthorizeWebSocketProtocols
              }
              fetchDocument={origin.fetch}
              readAccess={origin.readAccess}
              cacheKey={origin.cacheKey}
              subscribeAccessChanges={origin.subscribeAccessChanges}
              currentUserId={currentUserId}
              failed={(error, retry) =>
                error instanceof WorkspaceAccessDeniedError ? (
                  <AccessRequestScreen
                    resource={{ kind: 'workspace', id: route.workspaceId }}
                    onBack={backToDashboard}
                    onRetry={retry ?? undefined}
                  />
                ) : (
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
                )
              }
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
          )}
        </EditorOrigin>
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
      return <ProjectPage projectId={route.projectId} linkId={route.linkId} />;
    case 'team':
      return <TeamPage key={route.teamId} teamId={route.teamId} />;
    case 'team-settings':
      return (
        <TeamPage
          key={route.teamId}
          teamId={route.teamId}
          section={route.section}
        />
      );
    case 'drafts':
      return <DraftsPage />;
    case 'shared-with-me':
      return <SharedWithMePage />;
    case 'favorites':
      return <PersonalCollectionPage kind='favorites' />;
    case 'resource-trash':
      return <PersonalCollectionPage kind='resource-trash' />;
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

  const { auth } = composition.services;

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
      <AgentSessionProvider service={composition.services.agent}>
        <AgentDiscoveryStartup />
        <WorkspaceCatalogProvider
          service={composition.services.workspaceCatalog}
        >
          <WorkspacePreviewRuntimeProvider
            service={composition.services.workspacePreview}
          >
            {routes}
          </WorkspacePreviewRuntimeProvider>
        </WorkspaceCatalogProvider>
      </AgentSessionProvider>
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
          <AuthBoundary>
            <AuthenticatedOnboardingBoundary>
              <DocumentSyncProvider
                session={auth.session}
                createDocumentSync={composition.services.createDocumentSync}
              >
                {product}
              </DocumentSyncProvider>
            </AuthenticatedOnboardingBoundary>
          </AuthBoundary>
          {E2EAuthBridge ? (
            <Suspense fallback={null}>
              <E2EAuthBridge />
            </Suspense>
          ) : null}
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
