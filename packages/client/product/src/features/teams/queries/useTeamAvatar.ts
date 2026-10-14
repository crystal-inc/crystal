import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { type AvatarReference } from '@repo/api-contracts';
import { teamQueryKeys } from './useTeams';
export function useTeamAvatar(avatar: AvatarReference) {
  const { hosted } = useWorkspaceCatalog();
  const ownedUrl = useRef<string | null>(null);
  useMountEffect(() => () => {
    if (ownedUrl.current?.startsWith('blob:'))
      URL.revokeObjectURL(ownedUrl.current);
  });
  const query = useWorkspaceCatalogResourceQuery({
    key: [
      ...teamQueryKeys.all(hosted!.scope.key),
      'avatar',
      avatar.url,
      avatar.revision,
    ],
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const url = await hosted!.scope.assetUrl(avatar.url);
      if (signal.aborted) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        signal.throwIfAborted();
      }
      hosted!.scope.assertActive();
      const previous = ownedUrl.current;
      ownedUrl.current = url;
      if (previous !== url && previous?.startsWith('blob:'))
        URL.revokeObjectURL(previous);
      return url;
    },
  });
  return query;
}
