import {
  useCatalogNavigation,
  useCreateWorkspaceMutation,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceLocation } from '@repo/workspace';

/** Creates an untitled file at `location` and opens it. */
export function useNewFile(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { captureNavigation } = useCatalogNavigation();
  const create = useCreateWorkspaceMutation(location, origin);
  return {
    pending: create.isPending,
    createFile: () => {
      const navigate = captureNavigation();
      create.mutate(undefined, {
        onSuccess: (file) => {
          navigate({
            screen: 'editor',
            workspaceId: file.id,
            ...(origin?.linkId ? { linkId: origin.linkId } : {}),
          });
        },
        onError: () =>
          notify('Could not create the file. Try again.', {
            severity: 'error',
          }),
      });
    },
  };
}
