import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useWorkspaceCollection } from './useWorkspaceCollection';

export function useDraftWorkspaces(teamId: TeamId) {
  const { identity } = useWorkspaceCatalog();
  return useWorkspaceCollection({
    kind: 'drafts',
    teamId,
    userId: identity.userId,
  });
}
