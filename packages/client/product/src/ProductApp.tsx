import { lazy, Suspense } from 'react';
import { RouterProvider, useNavigation } from './navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import {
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
import { useMountEffect } from '@repo/shared/react';
import { installEditorDevtools } from '@/features/editor/devtools/installEditorDevtools';
import { maybeStartMetricsStream } from '@/features/editor/devtools/tabs/performance/metricsStream';
import { ApiProvider } from '@/shared/api/ApiProvider';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { getClientHost } from '@/platform';
import type { ProductComposition, ProductScreens } from './composition';
import { assertNeverRoute, type Route } from './navigation/routes';

// Keep the complete development-AI dependency graph out of production. Vite
// statically replaces DEV; Rollup removes this branch and its dynamic import in
// web builds and in every custom `tauri-*` production mode.
const DevAi = import.meta.env.DEV
  ? lazy(() =>
      import('@/dev/DevAi').then((module) => ({ default: module.DevAi })),
    )
  : null;

if (import.meta.env.DEV) installEditorDevtools();

function AppRoutes({ screens }: { screens: ProductScreens }) {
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
        <EditorScreen key={route.workspaceId} workspaceId={route.workspaceId} />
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

type DashboardRoute = Extract<
  Route,
  {
    screen: 'agent' | 'recent' | 'drafts' | 'projects' | 'project';
  }
>;

function WorkspaceDashboard({ route }: { route: DashboardRoute }) {
  return (
    <WorkspaceAppShell
      sidebar={<WorkspaceSidebar />}
      titlebar={<WorkspaceTopBar />}
      history={<span className='sr-only'>AI history</span>}
    >
      <DashboardRouteContent route={route} />
    </WorkspaceAppShell>
  );
}

function DashboardRouteContent({ route }: { route: DashboardRoute }) {
  switch (route.screen) {
    case 'agent':
      return <h1 className='text-title text-foreground'>Agent</h1>;
    case 'recent':
      return <h1 className='text-title text-foreground'>Recent</h1>;
    case 'drafts':
      return <h1 className='text-title text-foreground'>Drafts</h1>;
    case 'projects':
      return <h1 className='text-title text-foreground'>Projects</h1>;
    case 'project':
      return (
        <section aria-labelledby='workspace-project-title'>
          <h1
            id='workspace-project-title'
            className='text-title text-foreground'
          >
            Project
          </h1>
          <p className='sr-only'>{route.projectId}</p>
        </section>
      );
  }

  return assertNeverRoute(route);
}

interface ProductAppProps {
  composition: ProductComposition;
}

export function ProductApp({ composition }: ProductAppProps) {
  // DEV-only: when the page URL carries `?stream[=port]`, forward each frame's
  // profiler snapshot to a local collector so it can be watched live. No-op
  // otherwise (and in production).
  useMountEffect(() => {
    maybeStartMetricsStream();
  });

  useMountEffect(() => getClientHost().configureViewport(document));

  return (
    <ApiProvider>
      <WorkspaceCatalogProvider service={composition.services.workspaceCatalog}>
        <RouterProvider>
          <AppRoutes screens={composition.screens} />
          {DevAi && (
            <Suspense fallback={null}>
              <DevAi />
            </Suspense>
          )}
        </RouterProvider>
      </WorkspaceCatalogProvider>
    </ApiProvider>
  );
}
