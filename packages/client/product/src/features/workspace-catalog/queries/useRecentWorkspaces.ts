import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useWorkspaceCollection } from './useWorkspaceCollection';

export function useRecentWorkspaces(teamId: TeamId | null) {
  const { identity } = useWorkspaceCatalog();
  return useWorkspaceCollection({
    kind: 'recent',
    teamId,
    userId: identity.userId,
  });
}
