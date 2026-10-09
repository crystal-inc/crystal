import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  CommittedWorkspaceError,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { importWebPage, type ImportWebPageDeps } from '../core/importWebPage';
export function useImportWebPageMutation(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const { catalog, hosted, mutationOptions } = useWorkspaceCatalog();
  const mutation = useMutation({
    ...mutationOptions,
    mutationFn: (input: { target: string; options: ImportWebPageDeps }) =>
      importWebPage(input.target, input.options),
    retry: (count, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          count < mutationOptions.retry)),
  });
  return {
    ...mutation,
    capture: (): ImportWebPageDeps => ({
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
