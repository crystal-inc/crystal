import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { teamQueryKeys } from './useTeams';

export function useTeamMembers(teamId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const [search, setSearch] = useState('');
  const [memberPages, setMemberPages] = useState<readonly (string | null)[]>([
    null,
  ]);
  const [blockedPages, setBlockedPages] = useState<readonly (string | null)[]>([
    null,
  ]);
  const input = {
    teamId,
    members: { page: { after: memberPages.at(-1) ?? null, limit: 30 }, search },
    blocked: { page: { after: blockedPages.at(-1) ?? null, limit: 30 } },
  };
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...teamQueryKeys.team(hosted?.scope.key ?? 'unavailable', teamId),
      'management',
      input,
    ],
    enabled: hosted?.version === 2,
    queryFn: async ({ signal }) => {
      if (!hosted || hosted.version !== 2)
        throw new Error('Team management is unavailable.');
      const result = await hosted.api.teams.management.get(input, { signal });
      hosted.scope.assertActive();
      return result;
    },
  });
  return {
    ...query,
    search,
    setSearch: (value: string) => {
      setSearch(value);
      setMemberPages([null]);
    },
    nextMembers: () => {
      if (query.data?.members.next)
        setMemberPages([...memberPages, query.data.members.next]);
    },
    previousMembers: () => setMemberPages(memberPages.slice(0, -1)),
    hasPreviousMembers: memberPages.length > 1,
    nextBlocked: () => {
      if (query.data?.blocked?.next)
        setBlockedPages([...blockedPages, query.data.blocked.next]);
    },
    previousBlocked: () => setBlockedPages(blockedPages.slice(0, -1)),
    hasPreviousBlocked: blockedPages.length > 1,
  };
}

export function useTeamInvitations(teamId: string, enabled: boolean) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const [pages, setPages] = useState<readonly (string | null)[]>([null]);
  const input = { teamId, page: { after: pages.at(-1) ?? null, limit: 30 } };
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...teamQueryKeys.team(hosted?.scope.key ?? 'unavailable', teamId),
      'invitations',
      input,
    ],
    enabled: enabled && hosted?.version === 2,
    queryFn: async ({ signal }) => {
      if (!hosted || hosted.version !== 2)
        throw new Error('Team management is unavailable.');
      const result = await hosted.api.teams.invitations.list(input, { signal });
      hosted.scope.assertActive();
      return result;
    },
  });
  return {
    ...query,
    hasPrevious: pages.length > 1,
    previous: () => setPages(pages.slice(0, -1)),
    next: () => {
      if (query.data?.next) setPages([...pages, query.data.next]);
    },
  };
}
