import { useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceLocation } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import { observeProduct } from '@/features/product-analytics/core/observe';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import {
  CommittedWorkspaceError,
  useWorkspaceCatalog,
  workspaceReferenceForCatalog,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import type {
  ImportIntoNewFileDeps,
  NewFileImportResult,
} from '../core/importIntoNewFile';

/** Imports a file into a new workspace and opens it; each picked file completes, the latest opens. */
export interface NewFileImporter {
  pick(): Promise<void>;
  importFile(file: File): Promise<void>;
}

/**
 * The gesture that starts a file import (`importIntoNewFile`) and nothing
 * after it: the new file opens at once and the job shows its progress and
 * failure there (and counts its success, `runImportJob`). A failure before
 * the file opens is a toast. A gesture
 * outlives the page that started it: an earlier file keeps importing and
 * stays in its project when a later one is opened instead.
 */
export function useNewFileImport({
  location,
  origin,
  onImported,
  disabled = false,
  accept,
  importer,
}: {
  readonly location: WorkspaceLocation;
  readonly origin?: ResourceOrigin;
  onImported(workspaceId: string): void;
  /** While set, no gesture starts (the server still checks a started one). */
  readonly disabled?: boolean;
  readonly accept: { readonly label: string; readonly extensions: string[] };
  importer(
    file: File,
    options: ImportIntoNewFileDeps,
  ): Promise<NewFileImportResult>;
}): NewFileImporter {
  const context = useWorkspaceCatalog();
  const { catalog, hosted, mutationOptions } = context;
  const documents = useOptionalWorkspaceDocumentService();
  const { captureNavigation } = useNavigation();
  const mounted = useRef(true);
  const latest = useRef(0);
  useMountEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current += 1;
    };
  });
  const mutation = useMutation({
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
  // An attempt lives as long as the account it was started for.
  const live = () => !hosted?.scope.signal.aborted;
  const assertLive = () => {
    if (!live()) throw new Error('Import attempt ended.');
  };
  const shown = (attempt: number) =>
    mounted.current && attempt === latest.current;
  const begin = () => {
    if (disabled) return null;
    mutation.reset();
    return ++latest.current;
  };
  const capture = (): ImportIntoNewFileDeps => {
    if (!documents) throw new ProductCapabilityUnavailableError();
    return {
      catalog,
      location,
      documents,
      reference: (workspaceId: string) =>
        workspaceReferenceForCatalog(context, workspaceId, documents),
      assertCurrent: assertLive,
      beforeRegister: assertLive,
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
    };
  };
  // Once the file exists its job reports how the import ended.
  const failed = (error: unknown, jobStarted: boolean) => {
    if (!live()) {
      if (!jobStarted)
        observeProduct({ type: 'output', kind: 'import', status: 'cancelled' });
      return;
    }
    if (!jobStarted)
      observeProduct({ type: 'output', kind: 'import', status: 'failed' });
    console.error('Import failed:', error);
    notifyFailure(error, 'Import failed');
  };
  const run = async (
    attempt: number,
    file: File,
    options: ImportIntoNewFileDeps,
    navigate: ReturnType<typeof captureNavigation> | null,
    started: () => void,
  ) => {
    assertLive();
    const result = await mutation.mutateAsync({ file, options });
    started();
    if (!live()) {
      result.dispose();
      return;
    }
    // A later file is opened instead; this one stays listed and keeps importing.
    if (!shown(attempt)) {
      result.dispose();
      return;
    }
    try {
      if (options.hosted) {
        options.hosted.runtime.scope.assertActive();
        navigate?.({
          screen: 'editor',
          workspaceId: result.workspaceId,
          ...(options.hosted.origin?.linkId
            ? { linkId: options.hosted.origin.linkId }
            : {}),
        });
      } else onImported(result.workspaceId);
    } catch (error) {
      result.dispose();
      throw error;
    }
  };
  const start = async (choose: () => Promise<File | null>) => {
    const attempt = begin();
    if (attempt === null) return;
    let jobStarted = false;
    try {
      const navigate = hosted?.version === 2 ? captureNavigation() : null;
      const options = capture();
      const file = await choose();
      // A later gesture supersedes a pick still choosing its file, not one already importing.
      if (!file || !live() || !shown(attempt)) return;
      await run(attempt, file, options, navigate, () => {
        jobStarted = true;
      });
    } catch (error) {
      failed(error, jobStarted);
    }
  };
  return {
    importFile: (file) => start(async () => file),
    pick: () =>
      start(async () => {
        const files = await pickFilesWithFeedback({
          selection: 'single',
          filters: [accept],
        });
        return files ? files[0].toFile() : null;
      }),
  };
}
