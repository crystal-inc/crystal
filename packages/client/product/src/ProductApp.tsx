import { lazy, Suspense } from 'react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { RouterProvider, useNavigation } from './navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import {
  AgentPage,
  DraftsPage,
  ProjectPage,
  ProjectsPage,
  RecentPage,
  WorkspaceAppShell,
  WorkspaceSidebar,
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
import { useMountEffect } from '@repo/shared/react';
import { installEditorDevtools } from '@/features/editor/devtools/installEditorDevtools';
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
import { acquireDesignRunApplication } from '@/features/design-agent/designRunApplicationLifecycle';
import { DesignRunApplicationProvider } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { AuthBoundary } from '@/features/auth';
import { env } from '@/env';
import { WorkspaceRealtimeProvider } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import type {
  ProductAuthService,
  ProductComposition,
  ProductScreens,
  ProductServices,
} from './composition';
import { assertNeverRoute, type DashboardRoute } from './navigation/routes';

const FrontierEvaluatorRoute = import.meta.env.DEV
  ? lazy(() =>
      import('@/features/frontier-evaluator/FrontierEvaluatorRoute').then(
        (module) => ({ default: module.FrontierEvaluatorRoute }),
      ),
    )
  : null;

const frontierEvaluatorRoutePath = import.meta.env.DEV
  ? '/dev/frontier-evaluator'
  : null;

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
  connectLocalDocument,
}: {
  screens: ProductScreens;
  auth: ProductAuthService;
  connectLocalDocument?: ProductServices['connectLocalDocument'];
}) {
  const { route } = useNavigation();
  const EditorScreen = screens.editor ?? PrimaryLayout;

  switch (route.screen) {
    case 'agent':
    case 'recent':
    case 'drafts':
    case 'projects':
    case 'project':
      return <WorkspaceDashboard route={route} />;
    case 'editor':
      // `key` forces a clean remount when the user navigates to a
      // different workspace — `useBootstrapWorkspace` then runs its
      // mount-effect for the new id without per-effect dependency
      // choreography.
      return (
        <WorkspaceRealtimeProvider
          key={route.workspaceId}
          documentId={route.workspaceId}
          endpoint={workspaceRealtimeEndpoint(env.VITE_API_URL)}
          webSocketProtocols={auth.session.requireRealtimeProtocols()}
          onAuthenticationRevoked={auth.session.invalidate}
          prepareDocument={connectLocalDocument}
          fallback={
            <main className='min-h-screen bg-bg flex items-center justify-center'>
              <p className='text-title text-foreground-muted' role='status'>
                Opening workspace…
              </p>
            </main>
          }
        >
          <EditorScreen workspaceId={route.workspaceId} />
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
        <WorkspaceAppShell
          sidebar={<WorkspaceSidebar />}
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
      </RequireWorkspacePreviewRuntime>
    </RequireWorkspaceCatalog>
  );
}

function DashboardRouteContent({ route }: { route: DashboardRoute }) {
  switch (route.screen) {
    case 'agent':
      return <AgentPage />;
    case 'recent':
      return <RecentPage />;
    case 'drafts':
      return <DraftsPage />;
    case 'projects':
      return <ProjectsPage />;
    case 'project':
      return <ProjectPage projectId={route.projectId} />;
  }

  return assertNeverRoute(route);
}

interface ProductAppProps {
  composition: ProductComposition;
}

export class ProductCompositionError extends Error {
  readonly code = 'DESIGN_AGENT_RUNTIME_MISSING' as const;

  constructor() {
    super(
      'Authenticated design-agent runtime is missing from product composition',
    );
    this.name = 'ProductCompositionError';
  }
}

function ProductRuntime({ composition }: ProductAppProps) {
  // DEV-only: when the page URL carries `?stream[=port]`, forward each frame's
  // profiler snapshot to a local collector so it can be watched live. No-op
  // otherwise (and in production).
  useMountEffect(() => {
    maybeInstallProfilerFeed();
  });

  useMountEffect(() => getClientHost().configureViewport(document));

  useMountEffect(() => {
    const runtime = composition.services.designAgent;
    return runtime
      ? acquireDesignRunApplication(runtime, composition.services.auth.session)
      : undefined;
  });
  const designAgent = composition.services.designAgent;
  if (designAgent === undefined) throw new ProductCompositionError();

  const routes = (
    <RouterProvider>
      <AppRoutes
        screens={composition.screens}
        auth={composition.services.auth}
        connectLocalDocument={composition.services.connectLocalDocument}
      />
      {/* Product-wide toast host for every dashboard, editor, and tool route. */}
      <Toaster />
    </RouterProvider>
  );

  // Both providers are non-blocking and sit ABOVE the router, because both
  // capabilities are read from both sides of it: the dashboard lists and renames
  // workspaces, and the editor names the open one, records its visit and drives
  // its preview bakes. Neither one is allowed to gate a route — the screens that
  // cannot work without them say so themselves (see `WorkspaceDashboard`).
  return (
    <AuthBoundary
      session={composition.services.auth.session}
      signInHref={composition.services.auth.signInHref}
    >
      <ApiProvider>
        <WorkspaceCatalogProvider
          service={composition.services.workspaceCatalog}
        >
          <DesignRunApplicationProvider
            runtime={designAgent}
            authSession={composition.services.auth.session}
          >
            <WorkspacePreviewRuntimeProvider
              service={composition.services.workspacePreview}
            >
              {routes}
            </WorkspacePreviewRuntimeProvider>
          </DesignRunApplicationProvider>
        </WorkspaceCatalogProvider>
      </ApiProvider>
    </AuthBoundary>
  );
}

export function ProductApp({ composition }: ProductAppProps) {
  const isFrontierEvaluatorRoute =
    FrontierEvaluatorRoute !== null &&
    frontierEvaluatorRoutePath !== null &&
    window.location.pathname === frontierEvaluatorRoutePath;

  if (import.meta.env.DEV && isFrontierEvaluatorRoute) {
    return (
      <Suspense
        fallback={
          <main aria-label='Frontier blinded evaluator'>
            Loading blinded candidate renders…
          </main>
        }
      >
        <FrontierEvaluatorRoute />
      </Suspense>
    );
  }

  return <ProductRuntime composition={composition} />;
}
