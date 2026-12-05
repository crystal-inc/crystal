import { useMutation } from '@tanstack/react-query';
import type { ProductMutationOptions } from '@/shared/types/productDataOptions';
import { CommittedWorkspaceError } from '@/features/workspace-catalog';
import type {
  ImportIntoNewFileDeps,
  NewFileImportResult,
} from '../core/importIntoNewFile';

export function useNewFileImportMutation(
  importer: (
    file: File,
    options: ImportIntoNewFileDeps,
  ) => Promise<NewFileImportResult>,
  mutationOptions: ProductMutationOptions,
) {
  return useMutation({
    ...mutationOptions,
    mutationFn: (input: { file: File; options: ImportIntoNewFileDeps }) =>
      importer(input.file, input.options),
    // Re-running a committed mutation would create another resource.
    retry: (failureCount, error) =>
      !(error instanceof CommittedWorkspaceError) &&
      (mutationOptions.retry === true ||
        (typeof mutationOptions.retry === 'number' &&
          failureCount < mutationOptions.retry)),
  });
}
