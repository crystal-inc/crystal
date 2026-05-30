import '@repo/ai/experiments';

import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { env } from '@/env';

// NOTE (ai-scene-agent merge, 2026-05-30): main's predictive-autocomplete
// experiment lives in the submodule's main (`@repo/ai/experiments/autocomplete/*`),
// which this branch's submodule (`@repo/ai` @ 6f84adf) has NOT merged yet — its
// LLM-adapter layer (ModelClient.streamObject, fixture/google adapters,
// @ai-sdk/google ^2→^3) needs a dedicated reconciliation. Until that lands, the
// AutocompleteMount + `runExperiment('autocomplete')` (in useBootstrapWorkspace)
// are disabled so the app builds/runs. Re-enable both once the submodule merge
// brings `experiments/autocomplete/*`.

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
      {env.MODE !== 'production' && <AiDevPanel />}
    </RouterProvider>
  );
}
