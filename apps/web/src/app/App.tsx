import { useRouter } from './router';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { WorkspacePicker } from '@/features/workspace-picker';

export default function App() {
  const { route, navigate } = useRouter();

  if (route.screen === 'editor') {
    return (
      <PrimaryLayout
        workspaceId={route.workspaceId}
        onNavigateHome={() => navigate({ screen: 'picker' })}
      />
    );
  }

  return (
    <WorkspacePicker
      onOpenWorkspace={(id) => navigate({ screen: 'editor', workspaceId: id })}
      onCreateWorkspace={(id) => navigate({ screen: 'editor', workspaceId: id })}
    />
  );
}
