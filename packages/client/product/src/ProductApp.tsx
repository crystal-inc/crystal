import { lazy, Suspense } from 'react';
import { RouterProvider, useNavigation } from './navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';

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
import { ApiProvider } from '@/shared/api/ApiProvider';
import { getClientHost } from '@/platform';
import type { ProductComposition, ProductScreens } from './composition';

// Keep the complete development-AI dependency graph out of production. Vite
// statically replaces DEV; Rollup removes this branch and its dynamic import in
// web builds and in every custom `tauri-*` production mode.
const DevAi = import.meta.env.DEV
  ? lazy(() =>
      import('@/dev/DevAi').then((module) => ({ default: module.DevAi })),
    )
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

function AppRoutes({ screens }: { screens: ProductScreens }) {
  const { route } = useNavigation();
  const EditorScreen = screens.editor ?? PrimaryLayout;
  const WorkspacePickerScreen = screens.workspacePicker ?? WorkspacePicker;

  switch (route.screen) {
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
    case 'picker':
      return <WorkspacePickerScreen />;
  }
}

interface ProductAppProps {
  composition: ProductComposition;
}

export function ProductApp({ composition }: ProductAppProps) {
  // DEV-only: when the page URL carries `?stream[=port]`, forward each frame's
  // profiler snapshot to a local collector so it can be watched live. No-op
  // otherwise (and in production).
  useMountEffect(() => {
    maybeInstallProfilerFeed();
  });

  useMountEffect(() => getClientHost().configureViewport(document));

  return (
    <ApiProvider>
      <RouterProvider>
        <AppRoutes screens={composition.screens} />
        {DevAi && (
          <Suspense fallback={null}>
            <DevAi />
          </Suspense>
        )}
      </RouterProvider>
    </ApiProvider>
  );
}
