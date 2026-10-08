import type { ResourceOrigin } from '../resourceLinkContext';
import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { createWorkspace } from '../application/createWorkspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

export function useCreateWorkspaceMutation(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { catalog, hosted, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: () =>
      createWorkspace({
        catalog,
        location,
        ...(hosted?.version === 2 && origin
          ? { hosted: { runtime: hosted, origin } }
          : {}),
      }),
    ...mutationOptions,
  });
}
