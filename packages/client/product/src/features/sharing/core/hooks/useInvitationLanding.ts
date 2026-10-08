import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TeamId, ProjectId } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';

/** T16 extends this recipient landing. Route owns the credential; queries never persist it in keys. */
export function useInvitationLanding(token: string | null) {
  const { hosted } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const client = useQueryClient();
  const [opening] = useState(() => crypto.randomUUID());
  const inspection = useQuery({
    queryKey: ['invitation-landing', hosted?.scope.key, opening],
    enabled: !!token && hosted?.version === 2,
    queryFn: () => {
      if (!hosted || !token) throw new Error('Invitation unavailable');
      return hosted.api.sharing.invitations.inspect(
        { token },
        { signal: hosted.scope.signal },
      );
    },
    retry: false,
    gcTime: 0,
  });
  const acceptance = useMutation({
    mutationFn: () => {
      if (!hosted || !token) throw new Error('Invitation unavailable');
      return hosted.api.sharing.invitations.accept(
        { token },
        { signal: hosted.scope.signal },
      );
    },
    onSuccess: async ({ resource }) => {
      await client.invalidateQueries({ queryKey: ['workspace-catalog'] });
      hosted?.scope.assertActive();
      navigate(
        resource.kind === 'team'
          ? { screen: 'team', teamId: resource.id as TeamId }
          : resource.kind === 'project'
            ? { screen: 'project', projectId: resource.id as ProjectId }
            : { screen: 'editor', workspaceId: resource.id },
      );
    },
  });
  return {
    inspection,
    acceptance,
    unavailable: !token || hosted?.version !== 2,
  };
}
