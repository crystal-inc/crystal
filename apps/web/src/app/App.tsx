import '@repo/ai/experiments';

import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { env } from '@/env';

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
