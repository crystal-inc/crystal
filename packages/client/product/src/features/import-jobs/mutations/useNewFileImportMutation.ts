import { useMutation } from '@tanstack/react-query';
import type { ProductMutationOptions } from '@/shared/types/productDataOptions';
import { CommittedWorkspaceError } from '@/features/workspace-catalog';
import type {
  ImportIntoNewFileDeps,
  NewFileImportResult,
} from '../core/importIntoNewFile';

/** Starts one import into a new file, given where it goes. */
export type StartFileImport = (
  options: ImportIntoNewFileDeps,
) => Promise<NewFileImportResult>;

export function useNewFileImportMutation(
  mutationOptions: ProductMutationOptions,
) {
  return useMutation({
    ...mutationOptions,
    mutationFn: (input: {
      start: StartFileImport;
      options: ImportIntoNewFileDeps;
    }) => input.start(input.options),
    // Re-running a committed mutation would create another resource.
    retry: (failureCount, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          failureCount < mutationOptions.retry)),
  });
}
