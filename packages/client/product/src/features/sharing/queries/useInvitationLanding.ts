import {
  useWorkspaceCatalogResourceCache,
  useWorkspaceCatalogResourceQuery,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';

import { useState, useRef } from 'react';
import { useSharingScopeActive } from '../queries/useResourceSharing';
import { useMountEffect } from '@repo/shared/react';
import { useMutation } from '@tanstack/react-query';
import { type TeamId, type ProjectId } from '@repo/workspace';

import { useNavigation } from '@/navigation/RouterProvider';

/** T16 extends this recipient landing. Route owns the credential; queries never persist it in keys. */
export function useInvitationLanding(token: string | null) {
  const { hosted } = useWorkspaceCatalog();
  const { captureNavigation } = useNavigation();
  const active = useSharingScopeActive(hosted);
  const pending = useRef(false);
  const alive = useRef(false);
  const attempt = useRef(0);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      attempt.current += 1;
    };
  });
  const client = useWorkspaceCatalogResourceCache();
  const [opening] = useState(() => crypto.randomUUID());
  const inspection = useWorkspaceCatalogResourceQuery({
    key: [
      'workspace-catalog',
      'invitation-landing',
      hosted?.scope.key,
      opening,
    ],
    enabled: !!token && active,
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
    onSettled: () => {
      pending.current = false;
    },
    onSuccess: async ({ resource }, intent) => {
      if (!isCurrent(intent.attempt)) return;
      await client.invalidate();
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
    accept: () => {
      if (
        pending.current ||
        !active ||
        inspection.isFetching ||
        inspection.isError ||
        !inspection.data ||
        !['pending', 'accepted'].includes(inspection.data.status)
      )
        return;
      pending.current = true;
      acceptance.mutate({
        attempt: ++attempt.current,
        navigate: captureNavigation(),
      });
    },
    unavailable: !token || !active,
  };
}
