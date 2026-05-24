import '@repo/ai/experiments';

import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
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
            * v0.1 demo wiring: prefs / accept / dismiss are no-ops. The
            * single goal is to surface the keyboard contract + a11y mount
            * so the autocomplete flow can publish ghosts. Real prefs and
            * accept-commits-the-suggestion are follow-ups.
            */}
          <AutocompleteExperiment
            prefs={defaultAutocompletePrefs}
            onPrefsChange={() => {}}
            workspaceId="demo"
            ghostVisible
            canvasFocused
            onAccept={() => {}}
            onDismiss={() => {}}
          />
        </>
      )}
    </RouterProvider>
  );
}
