import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useCodeProjectOwnerId } from '../code-projects/useCodeProjectOwnerId';
import { useCodeProjectScope } from '../code-projects/useCodeProjectScope';
import { codeProjectOptions } from './codeProjectQueries';

/** Account-scoped local metadata; project contents stay in ordinary local directories. */
export function useCodeProjectOptions(workspaceId: string) {
  const ownerId = useCodeProjectOwnerId();
  const scope = useCodeProjectScope(workspaceId);
  return useQuery(
    codeProjectOptions(ownerId, workspaceId, getClientHost().localAi, {
      mode: 'all',
      scopeKey: scope.scopeKey,
      binding: scope.binding,
      ready: scope.ready,
    }),
  );
}
