import { CommittedWorkspaceError } from '../application/registerImportedWorkspace';
import type { ResourceOrigin } from '../resourceLinkContext';
import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { createWorkspace } from '../application/createWorkspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

/** What a caller may say about the file it asks for; everything else is the location's. */
export interface CreateWorkspaceVariables {
  readonly name?: string;
}

export function useCreateWorkspaceMutation(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { catalog, hosted, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (variables: CreateWorkspaceVariables | void) =>
      createWorkspace({
        catalog,
        location,
        ...(variables && variables.name ? { name: variables.name } : {}),
        ...(hosted?.version === 2
          ? {
              hosted: {
                runtime: hosted,
                origin:
                  origin ??
                  (location.kind === 'project'
                    ? hosted.links.capture({
                        kind: 'project',
                        id: location.projectId,
                      })
                    : undefined),
              },
            }
          : {}),
      }),
    ...mutationOptions,
    // Re-running a committed mutation would create another resource.
    retry: (failureCount, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          failureCount < mutationOptions.retry)),
  });
}
