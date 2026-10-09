import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  CommittedWorkspaceError,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import {
  importPenpotFile,
  type ImportPenpotFileOptions,
} from '../importPenpotFile';
export function useImportPenpotFileMutation(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { catalog, hosted, mutationOptions } = useWorkspaceCatalog();
  const mutation = useMutation({
    ...mutationOptions,
    mutationFn: (input: { file: File; options: ImportPenpotFileOptions }) =>
      importPenpotFile(input.file, input.options),
    retry: (count, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          count < mutationOptions.retry)),
  });
  return {
    ...mutation,
    capture: (): ImportPenpotFileOptions => ({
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
