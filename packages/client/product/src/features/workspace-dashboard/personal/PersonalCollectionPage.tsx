import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import {
  usePersonalCollection,
  type PersonalCollection,
} from './core/hooks/usePersonalCollection';

const labels = {
  drafts: 'Drafts',
  'shared-with-me': 'Shared with me',
  favorites: 'Favorites',
  'resource-trash': 'Personal trash',
};
const empty = {
  drafts:
    'Your personal workspaces will appear here. Create a workspace to get started.',
  'shared-with-me': 'Workspaces shared directly with you will appear here.',
  favorites: 'Your favorite workspaces will appear here.',
  'resource-trash':
    'Your deleted personal resources will appear here for 30 days.',
};
export function PersonalCollectionPage({ kind }: { kind: PersonalCollection }) {
  const collection = usePersonalCollection(kind);
  const { navigate } = useNavigation();
  const title = labels[kind];
  return (
    <CollectionPage.Frame aria-label={`${title} workspace collection`}>
      <CollectionPage.Toolbar>
        <h1 className='text-title font-medium text-foreground'>{title}</h1>
      </CollectionPage.Toolbar>
      <CollectionPage.Content>
        {collection.isPending ? (
          <CollectionLoading name={title} />
        ) : collection.isError ? (
          <CollectionError
            title={title}
            onRetry={() => void collection.refetch()}
          />
        ) : collection.data.kind === 'unavailable' ? (
          <p role='status'>Trash is available with a hosted catalog.</p>
        ) : collection.data.items.length === 0 ? (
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
          <WorkspaceGrid aria-label={`${title} workspaces`}>
            {collection.data.items.map((workspace) => (
              <WorkspaceCard
                key={workspace.id}
                workspace={workspace}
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
