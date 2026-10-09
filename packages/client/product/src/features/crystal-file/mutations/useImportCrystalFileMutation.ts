import { CommittedWorkspaceError } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import type { ResourceOrigin } from '@/features/workspace-catalog/resourceLinkContext';
import type { ImportCrystalFileOptions } from '../importCrystalFile';
import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { importCrystalFile } from '../importCrystalFile';
export function useImportCrystalFileMutation(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { catalog, hosted, mutationOptions } = useWorkspaceCatalog();
  const mutation = useMutation({
    ...mutationOptions,
    mutationFn: (input: { file: File; options: ImportCrystalFileOptions }) =>
      importCrystalFile(input.file, input.options),
    // Re-running a committed mutation would create another resource.
    retry: (failureCount, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          failureCount < mutationOptions.retry)),
  });
  return {
    ...mutation,
    capture: (): ImportCrystalFileOptions => ({
      catalog,
      location,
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
  };
}
