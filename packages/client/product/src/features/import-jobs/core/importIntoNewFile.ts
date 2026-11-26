/**
 * Import a file (a `.fig`, a `.crystal`) into a brand-new workspace the way a
 * web page is imported: the file is created empty and the caller navigates
 * to it at once, while a job (`importJobs`) reads the input in the background
 * and writes it in. Once the job has opened the file, its route shows its
 * loading surface until the content is in; a failure keeps the file and offers a retry with the same
 * input. Warnings are never shown, only counted (`import.warning`). A file the
 * server created whose setup then failed (`CommittedWorkspaceError`) is
 * opened and filled the same way, rather than left empty.
 */
import type { ImportSource } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import type {
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceLocation,
  WorkspaceRef,
} from '@repo/workspace';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import {
  CommittedWorkspaceError,
  registerImportedWorkspace,
  type CommittedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from '@/features/workspace-catalog';
import { runImportJob } from './importJobs';
import { reportImportFailure, type FailureAt } from './reportImportFailure';

export type CreateFileDeps = Omit<
  ImportIntoNewFileDeps,
  'documents' | 'reference'
>;

export interface ImportIntoNewFileDeps {
  readonly beforeRegister?: () => void | Promise<void>;
  readonly hosted?: RegisterImportedWorkspaceOptions['hosted'];
  readonly assertCurrent?: () => void;
  readonly catalog: WorkspaceCatalog;
  /** The project the import lands in — every workspace belongs to one. */
  readonly location: WorkspaceLocation;
  /** Opens the created file to fill it, wherever the user is by then. */
  readonly documents: WorkspaceDocumentService;
  reference(workspaceId: string): WorkspaceRef;
  readonly generateId?: () => string;
  readonly now?: () => number;
}

export interface NewFileImport<Prepared> {
  readonly source: ImportSource;
  readonly workspaceName: string;
  /** Refuses, before any file exists, what is known without reading the input. */
  admit?(): void;
  /** Reads the input up to what is written, in the background. */
  prepare(signal: AbortSignal): Promise<Prepared>;
  /** What a failure while preparing means. */
  readonly prepareFailure: FailureAt;
  /**
   * Writes the prepared content into the new file; answers its warnings.
   * `fresh` is false on a retry: the file may hold the user's work, which
   * the write must keep.
   */
  write(
    doc: WorkspaceDoc,
    prepared: Prepared,
    signal: AbortSignal,
    into: { readonly fresh: boolean },
  ): Promise<readonly ImportWarning[]>;
}

export interface NewFileImportResult {
  readonly committed?: CommittedWorkspace;
  /** The new workspace to navigate to. */
  readonly workspaceId: string;
  /** Always empty: the content arrives later, and its warnings go to analytics. */
  readonly warnings: readonly never[];
  /** Release the held warm doc if the user abandons the import before opening it. */
  readonly dispose: () => void;
}

export async function importIntoNewFile<Prepared>(
  spec: NewFileImport<Prepared>,
  deps: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  // The worker loads while the file is created.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  spec.admit?.();
  await deps.beforeRegister?.();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    hosted: deps.hosted,
    assertCurrent: deps.assertCurrent,
    catalog: deps.catalog,
    location: deps.location,
    generateId: deps.generateId,
    now: deps.now,
    workspaceName: spec.workspaceName,
    populate: async () => {},
  }).catch((error: unknown) => {
    if (!(error instanceof CommittedWorkspaceError)) throw error;
    // The job opens the file itself and reports what still fails there.
    console.error('Import setup failed:', error);
    return {
      workspaceId: error.committed.origin.resource.id,
      dispose: () => {},
      committed: error.committed,
    };
  });
  const ref = deps.reference(workspaceId);
  const hostedScope = deps.hosted?.runtime.scope;
  const owners = [deps.documents.lifetime, hostedScope?.signal].filter(
    (signal): signal is AbortSignal => signal !== undefined,
  );
  let attempted = false;
  // A write that landed is never repeated: a retry after it only finishes.
  let written = false;
  runImportJob(
    workspaceId,
    (signal, hold) => {
      const fresh = !attempted;
      attempted = true;
      if (written) return Promise.resolve();
      return reportImportFailure(signal, { source: spec.source }, (reached) =>
        fill(spec, deps.documents, ref, signal, {
          fresh,
          reached,
          hold,
          wrote: () => {
            written = true;
          },
          assertAuthority: () => hostedScope?.assertActive(),
        }),
      );
    },
    {
      signal: owners.length > 0 ? AbortSignal.any(owners) : undefined,
      catalog: deps.catalog,
    },
  );
  return { workspaceId, warnings: [], dispose, committed };
}

async function fill<Prepared>(
  spec: NewFileImport<Prepared>,
  documents: WorkspaceDocumentService,
  ref: WorkspaceRef,
  signal: AbortSignal,
  attempt: {
    readonly fresh: boolean;
    reached(failure: FailureAt): void;
    hold(): void;
    wrote(): void;
    assertAuthority(): void;
  },
): Promise<void> {
  const { reached, hold, assertAuthority } = attempt;
  reached(() => 'open-failed');
  const opened = await documents.open(ref, signal);
  let warnings: readonly ImportWarning[];
  try {
    // Until the file opens, its route shows the editor's own open and connection states.
    hold();
    reached(spec.prepareFailure);
    const prepared = await spec.prepare(signal);
    signal.throwIfAborted();
    reached(() => 'write-failed');
    // Write only for an owner still allowed to.
    assertAuthority();
    warnings = await spec.write(opened.doc, prepared, signal, {
      fresh: attempt.fresh,
    });
    attempt.wrote();
    signal.throwIfAborted();
  } finally {
    await opened.close();
  }
  observeWarnings(spec.source, warnings);
}

/**
 * The same import written before the file is handed out: the input is read
 * first, so a refused one creates nothing, and the file is created with its
 * content. For a copy made from a file the user already has (Duplicate, a
 * prepared benchmark), which opens only complete.
 */
export async function createFileWithImport<Prepared>(
  spec: NewFileImport<Prepared>,
  deps: CreateFileDeps,
): Promise<{
  readonly committed?: CommittedWorkspace;
  readonly workspaceId: string;
  readonly warnings: readonly ImportWarning[];
  readonly dispose: () => void;
}> {
  // The worker loads while the input is read.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  spec.admit?.();
  const never = new AbortController().signal;
  const prepared = await spec.prepare(never);
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  await deps.beforeRegister?.();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  let warnings: readonly ImportWarning[] = [];
  const created = await registerImportedWorkspace({
    hosted: deps.hosted,
    assertCurrent: deps.assertCurrent,
    catalog: deps.catalog,
    location: deps.location,
    generateId: deps.generateId,
    now: deps.now,
    workspaceName: spec.workspaceName,
    populate: async (doc) => {
      warnings = await spec.write(doc, prepared, never, { fresh: true });
    },
  });
  observeWarnings(spec.source, warnings);
  return { ...created, warnings };
}

function observeWarnings(
  source: ImportSource,
  warnings: readonly ImportWarning[],
): void {
  observeImportWarnings(
    source,
    warnings.map((warning) => ({ kind: warning.feature })),
  );
}
