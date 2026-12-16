import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { type AvatarReference } from '@repo/api-contracts';
import { readAvatarImage } from '@/shared/images/readAvatarImage';
import { teamQueryKeys } from './useTeams';

/** A Team photo: the server's image as a Blob, or the address of an external public one. */
export function useTeamAvatar(avatar: AvatarReference) {
  const { hosted } = useWorkspaceCatalog();
  return useWorkspaceCatalogResourceQuery({
    key: [
      ...teamQueryKeys.all(hosted!.scope.key),
      'avatar',
      avatar.url,
      avatar.revision,
    ],
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<Blob | string> => {
      const scope = hosted!.scope;
      scope.assertActive();
      const target = new URL(avatar.url, scope.endpoint);
      if (target.protocol !== 'https:' && target.protocol !== 'http:')
        throw new Error('Invalid public asset URL.');
      // External public avatars keep their URL and never receive server credentials.
      if (target.origin !== new URL(scope.endpoint).origin) return target.href;
      return readAvatarImage(await scope.fetch(target, { signal }), () => {
        signal.throwIfAborted();
        scope.assertActive();
      });
    },
  });
}
