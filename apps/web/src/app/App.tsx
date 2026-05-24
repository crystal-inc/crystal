import '@repo/ai/experiments';

import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
import { commandRegistry } from '@repo/ai/runtime';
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
    case 'picker':
      return <WorkspacePicker />;
  }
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
            * suggestion through `bridge.transact`.
            */}
          <AutocompleteExperiment
            prefs={defaultAutocompletePrefs}
            onPrefsChange={() => {}}
            workspaceId="demo"
            ghostVisible
            canvasFocused
            onAccept={() => commandRegistry.emit('accept', undefined, { experimentName: 'autocomplete' })}
            onDismiss={() => commandRegistry.emit('dismiss', undefined, { experimentName: 'autocomplete' })}
          />
        </>
      )}
    </RouterProvider>
  );
}
