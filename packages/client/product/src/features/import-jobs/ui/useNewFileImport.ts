import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceId, WorkspaceLocation } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import { observeProduct } from '@/features/product-analytics/core/observe';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import {
  useWorkspaceCatalog,
  workspaceReferenceForCatalog,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import type {
  ImportIntoNewFileDeps,
  NewFileImportResult,
} from '../core/importIntoNewFile';
import {
  useNewFileImportMutation,
  type StartFileImport,
} from '../mutations/useNewFileImportMutation';

/** Imports a file into a new workspace and opens it; each picked file completes, the latest opens. */
export interface NewFileImporter {
  pick(): Promise<void>;
  /** Answers the id of the file it opened, or null when none opened. */
  importFile(file: File): Promise<string | null>;
  importAll: ImportAll;
}

/**
 * Starts imports that read no file of this device, each into a file of its own. A single one
 * opens; several open nothing and join Recents, in the order given. Answers whether any got a file.
 */
type ImportAll = (starts: readonly StartFileImport[]) => Promise<boolean>;

/** Where an import's new file goes, and who opens it. */
export interface ImportDestination {
  readonly location: WorkspaceLocation;
  readonly origin?: ResourceOrigin;
  onImported(workspaceId: string): void;
  /** While set, no gesture starts (the server still checks a started one). */
  readonly disabled?: boolean;
}

/** Imports from a tool that has no files on this device to pick. */
export function useNewFilesImport(destination: ImportDestination): ImportAll {
  return useImportGesture(destination).importAll;
}

/** Imports picked or dropped files of one format. */
export function useNewFileImport({
  accept,
  importer,
  ...destination
}: ImportDestination & {
  readonly accept: { readonly label: string; readonly extensions: string[] };
  importer(
    file: File,
    options: ImportIntoNewFileDeps,
  ): Promise<NewFileImportResult>;
}): NewFileImporter {
  const { importAll, start, latest, shown } = useImportGesture(destination);
  return {
    importAll,
    importFile: (file) =>
      start(async () => (options) => importer(file, options)),
    pick: async () => {
      const attempt = latest.current + 1;
      await start(async () => {
        const files = await pickFilesWithFeedback({
          selection: 'single',
          filters: [accept],
        });
        const file = files ? await files[0].toFile() : null;
        return file && shown(attempt)
          ? (options) => importer(file, options)
          : null;
      });
    },
  };
}

/**
 * The gesture that starts a file import (`importIntoNewFile`) and nothing
 * after it: the new file opens at once and the job shows its progress and
 * failure there (and counts its success, `runImportJob`). A failure before
 * the file opens is a toast. A gesture
 * outlives the page that started it: an earlier file keeps importing and
 * stays in its project when a later one is opened instead.
 */
function useImportGesture({
  location,
  origin,
  onImported,
  disabled = false,
}: ImportDestination) {
  const context = useWorkspaceCatalog();
  const { catalog, hosted, identity, mutationOptions } = context;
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
  const mutation = useNewFileImportMutation(mutationOptions);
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
    notifyFailure(error, 'Import failed', 'import');
  };
  /** Opens the new file, unless the user went on to something else. */
  const show = (
    result: NewFileImportResult,
    attempt: number,
    options: ImportIntoNewFileDeps,
    navigate: ReturnType<typeof captureNavigation> | null,
  ): string | null => {
    if (!live()) {
      result.dispose();
      return null;
    }
    // A later file is opened instead; this one stays listed and keeps importing.
    if (!shown(attempt)) {
      result.dispose();
      return null;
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
    return result.workspaceId;
  };
  /**
   * Leaves the new files closed. They are the user's own work, so they count as visited, or
   * Recents would not have them.
   */
  const list = (made: readonly NewFileImportResult[]) => {
    const at = Date.now();
    made.forEach(({ workspaceId, dispose }, index) => {
      dispose();
      // The file exists either way: without the visit it only misses its place in Recents.
      catalog
        .recordVisit(workspaceId as WorkspaceId, identity.userId, at - index)
        .catch((error: unknown) =>
          console.warn('Recording an imported file failed:', error),
        );
    });
  };
  /** `choose` answers what to start, or null when the gesture was given up. */
  const start = async (
    choose: () => Promise<StartFileImport | null>,
  ): Promise<string | null> => {
    const attempt = begin();
    if (attempt === null) return null;
    let jobStarted = false;
    try {
      const navigate = hosted?.version === 2 ? captureNavigation() : null;
      const options = capture();
      const chosen = await choose();
      if (!chosen || !live()) return null;
      const result = await mutation.mutateAsync({ start: chosen, options });
      jobStarted = true;
      return show(result, attempt, options, navigate);
    } catch (error) {
      failed(error, jobStarted);
      return null;
    }
  };
  const importAll: ImportAll = async (starts) => {
    const attempt = begin();
    if (attempt === null) return false;
    let options: ImportIntoNewFileDeps;
    let navigate: ReturnType<typeof captureNavigation> | null;
    try {
      navigate = hosted?.version === 2 ? captureNavigation() : null;
      options = capture();
    } catch (error) {
      failed(error, false);
      return false;
    }
    const outcomes = await Promise.allSettled(
      starts.map((importing) =>
        mutation.mutateAsync({ start: importing, options }),
      ),
    );
    const made: NewFileImportResult[] = [];
    for (const outcome of outcomes)
      if (outcome.status === 'fulfilled') made.push(outcome.value);
      else failed(outcome.reason, false);
    if (starts.length > 1) {
      list(made);
      return made.length > 0;
    }
    const [only] = made;
    if (!only) return false;
    try {
      show(only, attempt, options, navigate);
    } catch (error) {
      failed(error, true);
    }
    return true;
  };
  return { importAll, start, latest, shown };
}
