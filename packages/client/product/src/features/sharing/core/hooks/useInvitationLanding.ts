import { useState, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TeamId, ProjectId } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';

/** T16 extends this recipient landing. Route owns the credential; queries never persist it in keys. */
export function useInvitationLanding(token: string | null) {
  const { hosted } = useWorkspaceCatalog();
  const { captureNavigation } = useNavigation();
  const alive = useRef(false);
  const attempt = useRef(0);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      attempt.current += 1;
    };
  });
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
  const isCurrent = (id: number) => {
    if (!alive.current || attempt.current !== id) return false;
    try {
      hosted?.scope.assertActive();
      return true;
    } catch {
      return false;
    }
  };
  const acceptance = useMutation({
    mutationFn: (_intent: {
      attempt: number;
      navigate: ReturnType<typeof captureNavigation>;
    }) => {
      if (!hosted || !token) throw new Error('Invitation unavailable');
      return hosted.api.sharing.invitations.accept(
        { token },
        { signal: hosted.scope.signal },
      );
    },
    onSuccess: async ({ resource }, intent) => {
      if (!isCurrent(intent.attempt)) return;
      await client.invalidateQueries({ queryKey: ['workspace-catalog'] });
      if (!isCurrent(intent.attempt)) return;
      intent.navigate(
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
    accept: () =>
      acceptance.mutate({
        attempt: ++attempt.current,
        navigate: captureNavigation(),
      }),
    unavailable: !token || hosted?.version !== 2,
  };
}
