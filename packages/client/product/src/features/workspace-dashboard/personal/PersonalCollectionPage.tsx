import { type ProjectId } from '@repo/workspace';
import { Button } from '@repo/ui-kit/buttons/Button';
import { ResourceTrashPage } from '../trash/ResourceTrashPage';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { DraftImportActions } from './DraftImportActions';
import {
  usePersonalCollection,
  type PersonalCollection,
} from './queries/usePersonalCollection';

const labels = {
  drafts: 'Drafts',
  'shared-with-me': 'Shared with me',
  favorites: 'Favorites',
  'resource-trash': 'Personal trash',
};
const empty = {
  drafts:
    'Your personal files stay in Drafts. Use New file or import a file to get started.',
  'shared-with-me':
    'Projects and files shared directly with you will appear here.',
  favorites: 'Your favorite files will appear here.',
  'resource-trash':
    'Your deleted personal resources will appear here for 30 days.',
};
export function PersonalCollectionPage({ kind }: { kind: PersonalCollection }) {
  return kind === 'resource-trash' ? (
    <ResourceTrashPage scope='personal' />
  ) : (
    <WorkspacePersonalCollection kind={kind} />
  );
}
function WorkspacePersonalCollection({ kind }: { kind: PersonalCollection }) {
  const collection = usePersonalCollection(kind);
  const { navigate } = useCatalogNavigation();
  const title = labels[kind];
  return (
    <CollectionPage.Frame aria-label={`${title} file collection`}>
      <CollectionPage.Toolbar>
        <h1 className='text-title font-medium text-foreground'>{title}</h1>
      </CollectionPage.Toolbar>
      <CollectionPage.Content>
        {kind === 'drafts' ? (
          <DraftImportActions
            disabled={collection.retired || collection.isPending}
          />
        ) : null}
        {collection.retired ? (
          <p role='status'>This collection is unavailable for this session.</p>
        ) : collection.isPending ? (
          <CollectionLoading name={title} />
        ) : collection.isError ? (
          <CollectionError
            title={title}
            onRetry={() => void collection.refetch()}
          />
        ) : collection.data.kind === 'unavailable' ? (
          <p role='status'>Trash is available with a hosted catalog.</p>
        ) : collection.data.items.length === 0 &&
          (collection.data.kind !== 'workspaces' ||
            collection.data.projects.length === 0) ? (
          <p className='text-label text-foreground-muted'>{empty[kind]}</p>
        ) : collection.data.kind === 'trash' ? (
          <ul className='space-y-3'>
            {collection.data.items.map((entry) => (
              <li
                key={`${entry.resource.kind}:${entry.resource.id}`}
                className='text-label'
              >
                <span>{entry.name}</span>
                <span className='ml-3 text-foreground-muted'>
                  Available until{' '}
                  {new Date(entry.expiresAt).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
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
                      kind === 'favorites'
                        ? 'favorites'
                        : kind === 'shared-with-me'
                          ? 'shared-with-me'
                          : 'drafts',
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
