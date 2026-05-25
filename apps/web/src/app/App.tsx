import '@repo/ai/experiments';

import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';
import { AiDevPanel } from '@repo/ai/devPanel';
import { queryClient } from '@/shared/http/queryClient';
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
    <QueryClientProvider client={queryClient}>
      <RouterProvider>
        <AppRoutes />
        {env.MODE !== 'production' && <AiDevPanel />}
      </RouterProvider>
      {env.MODE !== 'production' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
      )}
    </QueryClientProvider>
  );
}
