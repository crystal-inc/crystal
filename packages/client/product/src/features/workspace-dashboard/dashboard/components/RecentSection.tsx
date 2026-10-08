import type { TeamId } from '@repo/workspace';
import { useRecentWorkspaces } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../../workspace-collection/WorkspaceGrid';
import { DashboardSection } from './DashboardSection';
import { SectionEmpty } from './SectionEmpty';

const TITLE = 'Recents';

export function RecentSection({ teamId }: { teamId: TeamId | null }) {
  const { navigate } = useNavigation();
  const recent = useRecentWorkspaces(teamId);

  if (recent.isPending) {
    return (
      <DashboardSection title={TITLE} headingLevel={1}>
        <CollectionLoading name={TITLE} />
      </DashboardSection>
    );
  }

  if (recent.isError) {
    return (
      <DashboardSection title={TITLE} headingLevel={1}>
        <CollectionError title={TITLE} onRetry={() => void recent.refetch()} />
      </DashboardSection>
    );
  }

  if (recent.data.length === 0) {
    return (
      <DashboardSection title={TITLE} headingLevel={1}>
        <SectionEmpty>Workspaces you open will appear here.</SectionEmpty>
      </DashboardSection>
    );
  }

  return (
    <DashboardSection title={TITLE} headingLevel={1}>
      <WorkspaceGrid aria-label='Recent workspaces'>
        {recent.data.map((workspace) => (
          <WorkspaceCard
            key={workspace.id}
            workspace={workspace}
            actionSurface={{ kind: 'recent' }}
            onNavigate={(workspaceId) =>
              navigate({ screen: 'editor', workspaceId })
            }
          />
        ))}
      </WorkspaceGrid>
    </DashboardSection>
  );
}
