import '@repo/ai/experiments';

import { lazy, Suspense } from 'react';
import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';

// Bench/spike screens are code-split out of the main chunk — they're dev
// measurement tools that must still WORK in prod builds (the bench procedure
// runs against a prod build), but regular users should never download them.
const BenchScreen = lazy(() =>
  import('@/features/editor/bench/BenchScreen').then((m) => ({ default: m.BenchScreen })),
);
const SkiaSpikeScreen = lazy(() =>
  import('@/features/editor/spike/SkiaSpikeScreen').then((m) => ({ default: m.SkiaSpikeScreen })),
);
const TilingSpikeScreen = lazy(() =>
  import('@/features/editor/spike/TilingSpikeScreen').then((m) => ({
    default: m.TilingSpikeScreen,
  })),
);
const CaretSpikeScreen = lazy(() =>
  import('@/features/editor/spike/CaretSpikeScreen').then((m) => ({
    default: m.CaretSpikeScreen,
  })),
);
const ChromeSpikeScreen = lazy(() =>
  import('@/features/editor/spike/ChromeSpikeScreen').then((m) => ({
    default: m.ChromeSpikeScreen,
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
const ShadowSsimSpikeScreen = lazy(() =>
  import('@/features/editor/spike/ShadowSsimSpikeScreen').then((m) => ({
    default: m.ShadowSsimSpikeScreen,
  })),
);
const FlipGateSpikeScreen = lazy(() =>
  import('@/features/editor/spike/FlipGateSpikeScreen').then((m) => ({
    default: m.FlipGateSpikeScreen,
  })),
);
import { AiDevPanel } from '@repo/ai/devPanel';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
import { commandRegistry } from '@repo/ai/runtime';
import { useAiPreviewStore } from '@/features/editor/core/stores/aiPreview';
import { env } from '@/env';
import { useMountEffect } from '@repo/shared/react';
import { maybeStartMetricsStream } from '@/features/editor/devtools/profiler/metricsStream';

const defaultAutocompletePrefs = WorkspacePrefsSchema.parse({});

function AppRoutes() {
  const { route } = useNavigation();

  switch (route.screen) {
    case 'editor':
      // `key` forces a clean remount when the user navigates to a
      // different workspace — `useBootstrapWorkspace` then runs its
      // mount-effect for the new id without per-effect dependency
      // choreography.
      return <PrimaryLayout key={route.workspaceId} workspaceId={route.workspaceId} />;
    case 'bench':
      return (
        <Suspense fallback={null}>
          <BenchScreen key={route.sceneId} sceneId={route.sceneId} />
        </Suspense>
      );
    case 'spike-skia':
      return (
        <Suspense fallback={null}>
          <SkiaSpikeScreen />
        </Suspense>
      );
    case 'spike-tiling':
      return (
        <Suspense fallback={null}>
          <TilingSpikeScreen key={route.sceneId} sceneId={route.sceneId} />
        </Suspense>
      );
    case 'spike-caret':
      return (
        <Suspense fallback={null}>
          <CaretSpikeScreen />
        </Suspense>
      );
    case 'spike-chrome':
      return (
        <Suspense fallback={null}>
          <ChromeSpikeScreen />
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
    case 'spike-shadow-ssim':
      return (
        <Suspense fallback={null}>
          <ShadowSsimSpikeScreen />
        </Suspense>
      );
    case 'spike-flip-gate':
      return (
        <Suspense fallback={null}>
          <FlipGateSpikeScreen />
        </Suspense>
      );
    case 'picker':
      return <WorkspacePicker />;
  }
}

function AutocompleteMount() {
  // ghostVisible mirrors the AI preview consumer's overlay state — true while
  // a non-null payload is applied to LocalScene, false on dismiss / teardown.
  const ghostVisible = useAiPreviewStore((s) => s.ghostVisible);
  return (
    <AutocompleteExperiment
      prefs={defaultAutocompletePrefs}
      onPrefsChange={() => {}}
      workspaceId="demo"
      ghostVisible={ghostVisible}
      canvasFocused
      onAccept={() => commandRegistry.emit('accept', undefined, { experimentName: 'autocomplete' })}
      onDismiss={() => commandRegistry.emit('dismiss', undefined, { experimentName: 'autocomplete' })}
    />
  );
}

export default function App() {
  // DEV-only: when the page URL carries `?stream[=port]`, forward each frame's
  // profiler snapshot to a local collector so it can be watched live. No-op
  // otherwise (and in production).
  useMountEffect(() => {
    maybeStartMetricsStream();
  });

  return (
    <RouterProvider>
      <AppRoutes />
      {env.MODE !== 'production' && (
        <>
          <AiDevPanel />
          {/*
            * v0.1 demo wiring: prefs is a no-op. Accept / dismiss route Tab
            * and Esc into the autocomplete flow via the runtime command
            * registry; the flow's accept handler commits the pending
            * suggestion through `bridge.transact`. `ghostVisible` is sourced
            * from the AI preview store so the key-hint chip only appears
            * while a ghost suggestion is on screen.
            */}
          <AutocompleteMount />
        </>
      )}
    </RouterProvider>
  );
}
