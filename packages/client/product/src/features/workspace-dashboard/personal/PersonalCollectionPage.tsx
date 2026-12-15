import { type ProjectId } from '@repo/workspace';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import {
  usePersonalCollection,
  type PersonalCollection,
} from './queries/usePersonalCollection';

const labels = {
  drafts: 'Drafts',
  'shared-with-me': 'Shared with me',
};
const empty = {
  drafts: {
    title: 'No drafts yet',
    description:
      'Describe what you want above to start one, or use Import to bring in Figma, .crystal, or web content.',
  },
  'shared-with-me': {
    title: 'Nothing shared with you yet',
    description:
      'Projects and files shared directly with you will appear here.',
  },
};
export function PersonalCollectionPage({ kind }: { kind: PersonalCollection }) {
  const collection = usePersonalCollection(kind);
  const { navigate } = useCatalogNavigation();
  const title = labels[kind];
  return (
    <CollectionPage.Frame aria-label={`${title} file collection`}>
      {/* The page's title is in the action bar, beside the way back. */}
      <CollectionPage.Content>
        {collection.retired ? (
          <p role='status'>This collection is unavailable for this session.</p>
        ) : collection.isPending ? (
          <CollectionLoading name={title} />
        ) : collection.isError ? (
          <CollectionError
            title={title}
            onRetry={() => void collection.refetch()}
          />
        ) : collection.data.items.length === 0 &&
          collection.data.projects.length === 0 ? (
          <CollectionEmpty {...empty[kind]} />
        ) : (
          <>
            {collection.data.projects.length > 0 ? (
              <ul aria-label='Shared projects' className='mb-6 space-y-2'>
                {collection.data.projects.map((project) => (
                  <li key={project.id}>
                    <Button
                      disabled={
                        collection.isFetching || !project.capabilities.canView
                      }
                      onClick={() =>
                        navigate({
                          screen: 'project',
                          projectId: project.id as ProjectId,
                        })
                      }
                    >
                      {project.name}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <WorkspaceGrid aria-label={`${title} files`}>
              {collection.data.items.map((workspace) => (
                <WorkspaceCard
                  key={workspace.id}
                  workspace={workspace}
                  actionSurface={{
                    kind:
                      kind === 'shared-with-me' ? 'shared-with-me' : 'drafts',
                  }}
                  onNavigate={(workspaceId) =>
                    navigate({ screen: 'editor', workspaceId })
                  }
                />
              ))}
            </WorkspaceGrid>
          </>
        )}
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
