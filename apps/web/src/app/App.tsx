import '@repo/ai/experiments';

import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { BenchScreen } from '@/features/editor/bench/BenchScreen';
import { SkiaSpikeScreen } from '@/features/editor/spike/SkiaSpikeScreen';
import { TilingSpikeScreen } from '@/features/editor/spike/TilingSpikeScreen';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
import { commandRegistry } from '@repo/ai/runtime';
import { useAiPreviewStore } from '@/features/editor/core/stores/aiPreview';
import { env } from '@/env';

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
      return <BenchScreen key={route.sceneId} sceneId={route.sceneId} />;
    case 'spike-skia':
      return <SkiaSpikeScreen />;
    case 'spike-tiling':
      return <TilingSpikeScreen key={route.sceneId} sceneId={route.sceneId} />;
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
