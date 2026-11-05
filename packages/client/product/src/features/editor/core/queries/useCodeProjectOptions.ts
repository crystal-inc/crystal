import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useEditorTabsOwner } from '../hooks/useEditorTabs';
import { codeProjectOptions } from './codeProjectQueries';

/** Account-scoped local metadata; project contents stay in ordinary local directories. */
export function useCodeProjectOptions(workspaceId: string) {
  const { ownerId } = useEditorTabsOwner();
  return useQuery(
    codeProjectOptions(ownerId, workspaceId, getClientHost().localAi),
  );
}
