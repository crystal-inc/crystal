import { RouterProvider, useNavigation } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';

function AppRoutes() {
  const { route } = useNavigation();

  switch (route.screen) {
    case 'editor':
      return <PrimaryLayout workspaceId={route.workspaceId} />;
    case 'picker':
      return <WorkspacePicker />;
  }
}

export default function App() {
  return (
    <RouterProvider>
      <AppRoutes />
    </RouterProvider>
  );
}
