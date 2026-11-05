import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useCodeProjectOwnerId } from '../code-projects/useCodeProjectOwnerId';
import { codeProjectOptions } from './codeProjectQueries';

/** Account-scoped local metadata; project contents stay in ordinary local directories. */
export function useCodeProjectOptions(workspaceId: string) {
  const ownerId = useCodeProjectOwnerId();
  return useQuery(
    codeProjectOptions(ownerId, workspaceId, getClientHost().localAi),
  );
}
