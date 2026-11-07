import {
  useCatalogNavigation,
  useCurrentTeam,
  useRecentWorkspaces,
} from '@/features/workspace-catalog';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';

const TITLE = 'Recents';

/**
 * Every file the person has opened lately, most recent first — the whole of what the home
 * screen's Recents band pages through.
 */
export function RecentsPage() {
  const current = useCurrentTeam();
  const recent = useRecentWorkspaces(current.data?.id ?? null);
  const { navigate } = useCatalogNavigation();
  return (
    <CollectionPage.Frame aria-label='Recent files'>
      <CollectionPage.Content>
        {current.isPending || recent.isPending ? (
          <CollectionLoading name={TITLE} />
        ) : recent.isError ? (
          <CollectionError
            title={TITLE}
            onRetry={() => void recent.refetch()}
          />
        ) : recent.data.length === 0 ? (
          <CollectionEmpty
            title='No recent files'
            description='Files you open will appear here, most recent first.'
          />
        ) : (
          <WorkspaceGrid aria-label='Recent files'>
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
        )}
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
