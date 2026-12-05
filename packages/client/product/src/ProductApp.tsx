import {
  ProductAnalyticsLifetime,
  AnalyticsAccountPresence,
  OfflineAnalyticsCollectionLifetime,
} from '@/features/product-analytics/ProductAnalyticsLifetime';
import { useQueryClient } from '@tanstack/react-query';
import { LoadingScreen } from '@/shared/app-shell/layouts/LoadingScreen';
import { flushSync } from 'react-dom';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import { reportMissingRecoveryImages } from '@/features/local-library/reportMissingRecoveryImages';
import { LocalHostUnavailable } from '@/features/product-access/LocalHostUnavailable';
import { ProductIdentityBoundary } from '@/features/product-access/ProductIdentityBoundary';
import { createProductSessionLifecycle } from '@/features/auth/productSessionLifecycle';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import {
  ProductAccessProvider,
  useProductRuntimeContext,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import {
  useProductCapability,
  useDeviceAgentAvailable,
} from '@/features/product-access/useProductAccess';
import { FullAccessRequired } from '@/features/product-access/ProductCapabilityBoundary';
import { createAcquisitionContext } from '@/shared/acquisition/createAcquisitionContext';
import { useRetireProductQueries } from '@/features/auth/queries/useRetireProductQueries';
import type { ProductServices } from './composition';
import { editorWorkspaceRef } from '@/navigation/workspaceRoutes';
import {
  WorkspaceRuntimeProvider,
  WorkspaceDocumentsProvider,
} from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { createEditorResourceOrigin } from '@/features/editor/core/workspace/createEditorResourceOrigin';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import {
  RequireWorkspaceCatalog,
  WorkspaceCatalogProvider,
} from '@/features/workspace-catalog';

import { WorkspaceViewRevokedError } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import {
  WorkspaceAccessDeniedError,
  WorkspaceUpdateRejectedError,
} from '@/features/editor/core/workspace/hydrateFromAuthority';
import { AccessRequestScreen } from '@/features/sharing/ui/AccessRequestScreen';
import { DraftsPage } from '@/features/workspace-dashboard/drafts/DraftsPage';
import { SharedWithMePage } from '@/features/workspace-dashboard/shared-with-me/SharedWithMePage';
import { PersonalCollectionPage } from '@/features/workspace-dashboard/personal/PersonalCollectionPage';
import { TeamPage } from '@/features/teams/ui/TeamPage';
import { InvitationLanding } from '@/features/sharing/invitations/InvitationLanding';
import { lazy, Suspense, useState, useMemo, type ReactNode } from 'react';
import { RouterProvider, useNavigation } from './navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import {
  RecentsPage,
  DashboardPage,
  ProjectPage,
  WorkspaceAppShell,
  DashboardBarActions,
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
const E2EDistributionIdentity =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EDistributionIdentity').then(
          (module) => ({ default: module.E2EDistributionIdentity }),
        ),
      )
    : null;
const E2EDistributionBridge =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EDistributionBridge').then(
          (module) => ({ default: module.E2EDistributionBridge }),
        ),
      )
    : null;
import { useMountEffect } from '@repo/shared/react';
import { installTextEditingPolicy } from '@/shared/dom/installTextEditingPolicy';
import { installEditorDevtools } from '@/features/editor/devtools/installEditorDevtools';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { ApiProvider } from '@/shared/api/ApiProvider';
import { CodeProjectQueryEvents } from '@/features/editor/core/queries/CodeProjectQueryEvents';

import {
  RequireWorkspacePreviewRuntime,
  WorkspacePreviewRuntimeProvider,
} from '@/features/workspace-preview';
import { getClientHost } from '@/platform';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { AgentDiscoveryStartup } from '@/features/agent/queries/AgentDiscoveryStartup';
import { LocalAiSetupNotices } from '@/features/ai-agent/setup/LocalAiSetupNotices';
import { AuthServicesProvider } from '@/features/auth';
import { SettingsBar, SettingsPage } from '@/features/settings/SettingsPage';
import { useSettingsShortcut } from '@/features/settings/useSettingsShortcut';
import { AuthenticatedOnboardingBoundary } from '@/features/onboarding/AuthenticatedOnboardingBoundary';
import { useOnboardingSession } from '@/features/onboarding/core/OnboardingSession';
import { OnboardingSurface } from '@/features/editor/templates/primary/OnboardingSurface';
import { AppUpdateNotice } from '@/features/app-updates/AppUpdateNotice';
import { env } from '@/env';
import { WorkspaceRealtimeScope } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { restoreWorkspaceCanvasContent } from '@/features/editor/core/workspace/workspaceCanvasContent';
import { WorkspaceCanvas } from '@/features/editor/ui/editor/components/WorkspaceCanvas';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import {
  createBrowserContent,
  restoreBrowserContent,
} from '@/features/editor/core/browser/browserContent';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { workspaceIdFromPageEditorSpaceAnchor } from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import { StaleDocumentCacheCollection } from '@/features/workspace-catalog';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import { EditorErrorBoundary } from '@/features/editor/ui/status/EditorErrorBoundary';
import { EditorLoadingScreen } from '@/features/editor/ui/status/EditorLoadingScreen';
import { EditorLoadingSurface } from '@/features/editor/templates/primary/EditorLoadingSurface';
import { ImportJobGate } from '@/features/import-jobs/ui/ImportJobGate';
import { WorkspaceSwitchChromeProvider } from '@/features/editor/templates/primary/shell/WorkspaceSwitchChrome';
import { workspaceRefKey } from '@repo/workspace';
import { workspaceOpenErrorMessage } from '@/features/editor/core/workspace/workspaceOpenErrorMessage';
import { describeLocalStorageFailure } from '@/shared/describeLocalStorageFailure';

import {
  type ProductAuthService,
  type ProductComposition,
  type ProductScreens,
} from './composition';
import {
  assertNeverRoute,
  type DashboardRoute,
  type SettingsReturnRoute,
  type SettingsSection,
} from './navigation/routes';

if (import.meta.env.DEV) installEditorDevtools();

function workspaceRealtimeEndpoint(apiUrl: string): string {
  const endpoint = new URL('/realtime/workspace', apiUrl);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  return endpoint.href;
}

function maybeInstallProfilerFeed(): void {
  if (!import.meta.env.DEV) return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('stream')) return;
  const port = params.get('stream') || '8787';
  void import('@/features/editor/devtools/tabs/performance/profilerFeed').then(
    ({ installProfilerFeed }) => installProfilerFeed(port),
  );
}

function AppRoutes({
  screens,
  auth,
  documents,
}: {
  screens: ProductScreens;
  auth: ProductAuthService;
  documents: WorkspaceDocumentService;
}) {
  useSettingsShortcut();
  const authenticated = auth.session.getSnapshot();
  const identity = useProductRuntimeContext();
  const onboarding = useOnboardingSession();
  if (identity.kind === 'online' && authenticated.status !== 'authenticated')
    return null;
  // A pending onboarding comes before any screen: the route is kept and shown once it finishes.
  if (onboarding) return <OnboardingSurface session={onboarding} />;
  return (
    <>
      {/* Past sign-in and onboarding only: neither screen shows it. */}
      <AppUpdateNotice />
      <ProductScreen
        screens={screens}
        documents={documents}
        identity={identity}
        authenticated={authenticated}
      />
    </>
  );
}

function ProductScreen({
  screens,
  documents,
  identity,
  authenticated,
}: {
  screens: ProductScreens;
  documents: WorkspaceDocumentService;
  identity: ReturnType<typeof useProductRuntimeContext>;
  authenticated: ReturnType<ProductAuthService['session']['getSnapshot']>;
}) {
  const { route, navigate } = useNavigation();
  const EditorScreen = screens.editor ?? PrimaryLayout;
  const collaboration = useProductCapability('collaboration');
  const ai = useDeviceAgentAvailable();
  const cloud = useProductCapability('cloud-projects');
  const backToDashboard = () =>
    navigate({
      screen: 'dashboard',
      ...('libraryId' in route && route.libraryId
        ? { libraryId: route.libraryId }
        : {}),
    });

  if (
    (!collaboration &&
      ['team', 'team-settings', 'shared-with-me', 'invitation'].includes(
        route.screen,
      )) ||
    (!ai && route.screen === 'settings' && route.section === 'agents') ||
    (!cloud && route.screen === 'editor' && !route.libraryId)
  )
    return <FullAccessRequired />;

  switch (route.screen) {
    case 'local-unavailable':
      return (
        <EditorFailureScreen
          title='Local link is unavailable'
          message='This link does not identify a valid local library or file.'
          onBack={backToDashboard}
        />
      );
    case 'team':
    case 'team-settings':
    case 'drafts':
    case 'recents':
    case 'shared-with-me':
    case 'favorites':
    case 'resource-trash':
    case 'dashboard':
    case 'project':
      return <WorkspaceDashboard route={route} />;
    case 'invitation':
      return (
        <RequireWorkspaceCatalog
          pending={
            <EditorLoadingScreen
              message='Loading invitation…'
              onBack={backToDashboard}
            />
          }
          failed={() => (
            <EditorFailureScreen
              title='Invitation could not load'
              message='Reload to try again.'
              onBack={backToDashboard}
            />
          )}
        >
          <InvitationLanding key={route.token} token={route.token} />
        </RequireWorkspaceCatalog>
      );
    case 'editor': {
      const reference = editorWorkspaceRef(route, {
        accountId:
          identity.kind === 'local-library'
            ? identity.accountId
            : identity.access.userId,
        sessionId:
          authenticated.status === 'authenticated'
            ? authenticated.principal.sessionId
            : '',
        endpoint: env.VITE_API_URL,
      });
      // `key` forces a clean remount when the user navigates to a
      // different workspace — `useBootstrapWorkspace` then runs its
      // mount-effect for the new id without per-effect dependency
      // choreography. The editor opens over the realtime document the server
      // owns, on the session the boundary above has already established.
      const editor = (
        <EditorErrorBoundary
          key={`${route.workspaceId}:${route.conversationId ?? ''}:${route.linkId ?? ''}`}
          onBack={backToDashboard}
        >
          <WorkspaceRuntimeProvider
            reference={reference}
            service={documents}
            failed={(error, retry) =>
              error instanceof WorkspaceAccessDeniedError ? (
                <AccessRequestScreen
                  accessRemoved={error instanceof WorkspaceViewRevokedError}
                  resource={{ kind: 'workspace', id: route.workspaceId }}
                  onBack={backToDashboard}
                  onRetry={retry ?? undefined}
                />
              ) : error instanceof WorkspaceUpdateRejectedError ? (
                <EditorFailureScreen
                  title="Your recent changes to this file couldn't be saved"
                  message={workspaceOpenErrorMessage(error)}
                  onBack={backToDashboard}
                  action={
                    retry ? { label: 'Retry sync', onClick: retry } : undefined
                  }
                />
              ) : (
                <EditorFailureScreen
                  title='File failed to open'
                  // TEMP diagnostic: show the raw cause in development.
                  message={
                    import.meta.env.DEV
                      ? `${workspaceOpenErrorMessage(error)} [${error.name}: ${error.message}${error.cause instanceof Error ? ` ← ${error.cause.name}: ${error.cause.message}` : error.cause ? ` ← ${String(error.cause)}` : ''}]`
                      : workspaceOpenErrorMessage(error)
                  }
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
                severity='warning'
                title="Can't reach the server"
                message='Still trying to open this file…'
                onBack={backToDashboard}
                action={{ label: 'Retry connection', onClick: retry }}
              />
            )}
            fallback={
              <EditorLoadingSurface
                workspaceId={route.workspaceId}
                reference={reference}
                onBack={backToDashboard}
              />
            }
          >
            <ImportJobGate
              workspaceId={route.workspaceId}
              importing={
                <EditorLoadingSurface
                  workspaceId={route.workspaceId}
                  reference={reference}
                  onBack={backToDashboard}
                />
              }
            >
              <EditorScreen
                workspaceId={route.workspaceId}
                conversationId={route.conversationId}
              />
            </ImportJobGate>
          </WorkspaceRuntimeProvider>
        </EditorErrorBoundary>
      );
      return (
        <WorkspaceSwitchChromeProvider
          workspaceKey={workspaceRefKey(reference)}
        >
          {editor}
        </WorkspaceSwitchChromeProvider>
      );
    }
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
    // Settings is a page of the dashboard's window: the same element as the
    // collections above, so moving between them changes the tray, not the window.
    case 'profile':
      return (
        <WorkspaceDashboard
          route={{ screen: 'dashboard' }}
          settings={{ section: 'profile' }}
        />
      );
    case 'settings':
      return (
        <WorkspaceDashboard
          route={settingsHome(route.returnTo)}
          settings={{ section: route.section, returnTo: route.returnTo }}
        />
      );
  }

  return assertNeverRoute(route);
}

/** Durable content lives above the keyed Main document and every route. */
function ProductEditorLifetime({
  auth,
  children,
  documents,
}: {
  auth: ProductAuthService;
  children: ReactNode;
  documents: WorkspaceDocumentService;
}) {
  const cloud = useProductCapability('cloud-projects');
  const [documentFetch] = useState(() => createAuthorizedFetch(auth.session));
  const session = useSession();
  const cacheOwner =
    cloud && session.status === 'authenticated'
      ? {
          endpoint: new URL(env.VITE_API_URL).href,
          accountId: session.principal.userId,
          sessionId: session.principal.sessionId,
        }
      : null;
  const identity = useProductRuntimeContext();
  const ownerId =
    identity.kind === 'local-library'
      ? identity.accountId
      : identity.access.userId;
  if (cloud && session.status !== 'authenticated') return null;
  const editor = (
    <EditorTabsProvider
      key={ownerId}
      ownerId={ownerId}
      createCanvas={(workspaceId, pageId, title, reference, paneId = 'side') =>
        restoreWorkspaceCanvasContent(
          {
            descriptor: {
              viewId: crypto.randomUUID(),
              paneId,
              resource: {
                kind: 'canvas',
                key: workspaceId + ':' + pageId,
                workspaceId,
                pageId,
                reference,
              },
            },
            title,
            viewState: null,
          },
          (request) => <WorkspaceCanvas request={request} />,
          (saved) => documents.restore(saved),
        )
      }
      createBrowser={(paneId, url, workspaceId, codeProject) =>
        createBrowserContent(
          getClientHost().browser,
          (request) => <BrowserView request={request} />,
          url,
          { paneId, workspaceId, codeProject },
        )
      }
    >
      <EditorSpaceProvider
        persistence={{
          ownerId,
          content: {
            browser: (tab, context) =>
              restoreBrowserContent(
                tab,
                getClientHost().browser,
                (request) => <BrowserView request={request} />,
                workspaceIdFromPageEditorSpaceAnchor(context.anchor),
              ),
            canvas: (tab) =>
              restoreWorkspaceCanvasContent(
                tab,
                (request) => <WorkspaceCanvas request={request} />,
                (saved) => documents.restore(saved),
              ),
          },
        }}
      >
        {children}
      </EditorSpaceProvider>
    </EditorTabsProvider>
  );
  if (!cloud) return editor;
  return (
    <WorkspaceRealtimeScope
      lifecycle={documents.hostedLifecycle}
      configuration={{
        endpoint: workspaceRealtimeEndpoint(env.VITE_API_URL),
        webSocketProtocols: auth.session.requireRealtimeProtocols,
        reauthorizeWebSocketProtocols:
          auth.session.reauthorizeRealtimeProtocols,
        fetchDocument: documentFetch,
        resolveDocumentConfiguration: (id) =>
          createEditorResourceOrigin(auth.session, id),
        currentUserId: () => {
          const snapshot = auth.session.getSnapshot();
          return snapshot.status === 'authenticated'
            ? snapshot.principal.userId
            : null;
        },
      }}
    >
      {cacheOwner && (
        <StaleDocumentCacheCollection
          key={JSON.stringify(cacheOwner)}
          owner={cacheOwner}
        />
      )}
      {editor}
    </WorkspaceRealtimeScope>
  );
}

/** The dashboard Settings stands in for: the one of the library it was opened from. */
function settingsHome(returnTo?: SettingsReturnRoute): DashboardRoute {
  return returnTo && 'libraryId' in returnTo && returnTo.libraryId
    ? { screen: 'dashboard', libraryId: returnTo.libraryId }
    : { screen: 'dashboard' };
}

function WorkspaceDashboard({
  route,
  settings,
}: {
  route: DashboardRoute;
  /** Shows Settings in the window's tray in place of the route's collection. */
  settings?: { section: SettingsSection; returnTo?: SettingsReturnRoute };
}) {
  const { navigate } = useNavigation();
  const backToDashboard = () => navigate({ screen: 'dashboard' });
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
      pending={
        <EditorLoadingScreen
          message='Loading workspace catalog…'
          onBack={backToDashboard}
        />
      }
      failed={(error) => (
        <EditorFailureScreen
          title='Your files could not load'
          message={
            describeLocalStorageFailure(error) ??
            'Nothing was lost. Try again, and if this keeps happening, restart Crystal.'
          }
          onBack={backToDashboard}
          action={RELOAD_ACTION}
        />
      )}
    >
      <RequireWorkspacePreviewRuntime
        pending={
          <EditorLoadingScreen
            message='Loading workspace previews…'
            onBack={backToDashboard}
          />
        }
        failed={(error) => (
          <EditorFailureScreen
            title='File previews could not load'
            message={
              describeLocalStorageFailure(error) ??
              'Your files are safe. Try again, and if this keeps happening, restart Crystal.'
            }
            onBack={backToDashboard}
            action={RELOAD_ACTION}
          />
        )}
      >
        <ReactProfilerBoundary id='dashboard'>
          <WorkspaceAppShell
            route={route}
            actions={<DashboardBarActions route={route} />}
            current={!settings}
            bar={
              settings ? (
                <SettingsBar returnTo={settings.returnTo} />
              ) : undefined
            }
          >
            {settings ? (
              <SettingsPage section={settings.section} />
            ) : (
              <DashboardRouteContent route={route} />
            )}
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

/** The dashboard's gates have no retry of their own: opening again is a reload. */
const RELOAD_ACTION = {
  label: 'Try again',
  onClick: () => window.location.reload(),
};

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
    case 'recents':
      return <RecentsPage />;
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

const productServices =
  createAcquisitionContext<ProductServices>('ProductServices');
type ActiveProductRuntime = {
  context: ProductRuntimeContext;
  services: ProductServices;
};
type PublishProductRuntime = (runtime: ActiveProductRuntime) => () => void;
function ProductRuntime({ composition }: ProductAppProps) {
  useMountEffect(() => {
    maybeInstallProfilerFeed();
  });
  useMountEffect(() => getClientHost().configureViewport(document));
  useMountEffect(() => installTextEditingPolicy(document));
  const { auth } = composition;
  const [activeRuntime, setActiveRuntime] =
    useState<ActiveProductRuntime | null>(null);
  const publishRuntime: PublishProductRuntime = (runtime) => {
    setActiveRuntime(runtime);
    return () =>
      setActiveRuntime((current) => (current === runtime ? null : current));
  };
  const [transitions] = useState(() =>
    getClientHost().localLibrary
      ? createProductSessionLifecycle(async () => {
          await getClientHost().localLibraryIdentity?.forget();
        })
      : undefined,
  );
  const [closeProtection, setCloseProtection] = useState<
    'ready' | 'pending' | 'failed'
  >(() => (getClientHost().registerCloseBarrier ? 'pending' : 'ready'));
  useMountEffect(() => {
    if (!transitions) return;
    let disposed = false,
      stop: (() => void) | undefined;
    void getClientHost()
      .registerCloseBarrier?.({
        beforeClose: () => flushSync(() => transitions.beginLocalChange()),
        drain: () => transitions.drain(),
        failed: (error) => {
          transitions.report(error);
          transitions.afterChange();
        },
      })
      .then(
        (release) => {
          if (disposed) release();
          else {
            stop = release;
            setCloseProtection('ready');
          }
        },
        () => {
          if (!disposed) setCloseProtection('failed');
        },
      );
    return () => {
      disposed = true;
      stop?.();
    };
  });
  return (
    <RouterProvider>
      <ApiProvider>
        <ProductAnalyticsLifetime session={auth.session} />
        <CodeProjectQueryEvents />
        <AuthServicesProvider
          session={auth.session}
          api={auth.api}
          transitions={transitions}
        >
          {closeProtection === 'ready' ? (
            <ProductIdentityBoundary auth={auth}>
              {(context) => (
                <>
                  {E2EDistributionIdentity ? (
                    <Suspense fallback={null}>
                      <E2EDistributionIdentity context={context} />
                    </Suspense>
                  ) : null}
                  <ProductServiceAcquisition
                    key={
                      context.kind === 'online'
                        ? JSON.stringify([
                            context.access.userId,
                            context.access.edition,
                            context.access.revision,
                          ])
                        : JSON.stringify([context.accountId, context.libraryId])
                    }
                    composition={composition}
                    context={context}
                    publishRuntime={publishRuntime}
                  />
                </>
              )}
            </ProductIdentityBoundary>
          ) : closeProtection === 'failed' ? (
            <main>
              <p role='alert'>
                Crystal could not prepare local file protection.
              </p>
              <button onClick={() => window.location.reload()}>
                Retry opening Crystal
              </button>
            </main>
          ) : (
            <LoadingScreen label='Opening Crystal…' />
          )}
          {E2EAuthBridge ? (
            <Suspense fallback={null}>
              <E2EAuthBridge />
            </Suspense>
          ) : null}
          {/* One route-independent profiler shell. It sits outside the product
              boundary so opening the profiler never records the tool itself,
              and inside the auth services: its scene launcher opens the
              signed-in account's Performance workspaces. */}
          {import.meta.env.DEV ? (
            <ProductAccessProvider value={activeRuntime?.context ?? null}>
              <AgentSessionProvider
                service={activeRuntime?.services.agent ?? null}
              >
                <EditorDevtools
                  workspaceCatalogService={
                    activeRuntime?.services.workspaceCatalog
                  }
                />
              </AgentSessionProvider>
            </ProductAccessProvider>
          ) : null}
        </AuthServicesProvider>
      </ApiProvider>
    </RouterProvider>
  );
}
function ProductServiceAcquisition({
  composition,
  context,
  publishRuntime,
}: {
  composition: ProductComposition;
  context: ProductRuntimeContext;
  publishRuntime: PublishProductRuntime;
}) {
  const queryClient = useQueryClient();
  const retireQueries = useRetireProductQueries();
  const transitions = useOptionalAuthTransitions();
  const full = context.kind === 'online' && context.access.edition === 'pro';
  if (!full && !getClientHost().localLibrary) return <LocalHostUnavailable />;
  return (
    <productServices.Provider
      acquire={async (signal) => {
        signal.throwIfAborted();
        const stopDeviceServices =
          await getClientHost().startDeviceServices?.(signal);
        let services: ProductServices;
        try {
          signal.throwIfAborted();
          services = composition.createServices(context, queryClient);
        } catch (error) {
          stopDeviceServices?.();
          throw error;
        }
        return {
          value: services,
          release: () => {
            const stoppingDeviceServices = Promise.resolve(
              stopDeviceServices?.(),
            );
            retireQueries();
            if (transitions)
              transitions.retain(
                async () => {
                  await stoppingDeviceServices;
                  await services.dispose?.();
                },
                async () => {
                  const missing = await services.exportRecovery?.();
                  if (missing) reportMissingRecoveryImages(missing);
                },
              );
            else
              void stoppingDeviceServices
                .then(() => services.dispose?.())
                .catch(() => {});
          },
        };
      }}
    >
      <productServices.Require
        pending={<LoadingScreen label='Opening Crystal…' />}
        failed={(error) => <p role='alert'>{error.message}</p>}
      >
        <MountedProduct
          composition={composition}
          publishRuntime={publishRuntime}
        />
      </productServices.Require>
    </productServices.Provider>
  );
}
function MountedProduct({
  composition,
  publishRuntime,
}: {
  composition: ProductComposition;
  publishRuntime: PublishProductRuntime;
}) {
  const services = productServices.useValue();
  const context = useProductRuntimeContext();
  useMountEffect(() => publishRuntime({ context, services }));
  const { auth } = composition;
  const full = useProductCapability('cloud-projects');
  const documents = useMemo(
    () =>
      services.documents ??
      createWorkspaceDocumentService({
        session: auth.session,
        apiUrl: env.VITE_API_URL,
        // No on-device agent here: only the account's services lease its principal.
        localLibrary: getClientHost().localLibrary,
      }),
    [services.documents, auth.session],
  );
  const routes = (
    <ReactProfilerBoundary id='route'>
      <AppRoutes
        screens={composition.screens}
        auth={auth}
        documents={documents}
      />
    </ReactProfilerBoundary>
  );
  const product = (
    <DocumentSyncProvider
      session={auth.session}
      createDocumentSync={full ? services.createDocumentSync : undefined}
    >
      <WorkspaceDocumentsProvider service={documents}>
        {/* Pro's agent serves hosted and local documents; Free's only local ones. */}
        <AgentSessionProvider service={services.agent}>
          <ProductEditorLifetime auth={auth} documents={documents}>
            {services.agent ? <AgentDiscoveryStartup /> : null}
            <LocalAiSetupNotices />
            <WorkspaceCatalogProvider service={services.workspaceCatalog}>
              <WorkspacePreviewRuntimeProvider
                service={services.workspacePreview}
              >
                {routes}
              </WorkspacePreviewRuntimeProvider>
            </WorkspaceCatalogProvider>
            {E2EDistributionBridge ? (
              <Suspense fallback={null}>
                <E2EDistributionBridge services={services} />
              </Suspense>
            ) : null}
          </ProductEditorLifetime>
        </AgentSessionProvider>
      </WorkspaceDocumentsProvider>
    </DocumentSyncProvider>
  );
  const accountId =
    context.kind === 'online' ? context.access.userId : context.accountId;
  return (
    <>
      {context.kind === 'local-library' ? (
        <OfflineAnalyticsCollectionLifetime
          key={accountId}
          accountId={accountId}
        />
      ) : null}
      <AnalyticsAccountPresence
        key={`${accountId}:${full ? 'hosted' : 'local'}`}
        accountId={accountId}
        storage={full ? 'hosted' : 'local'}
        onboarding
      />
      <AuthenticatedOnboardingBoundary cloud={full}>
        {product}
      </AuthenticatedOnboardingBoundary>
    </>
  );
}

export function ProductApp({ composition }: ProductAppProps) {
  return (
    <OverlayProvider>
      <ProductRuntime composition={composition} />
    </OverlayProvider>
  );
}
