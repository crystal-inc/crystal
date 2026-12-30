/**
 * Import a file (a `.fig`, a `.penpot`, a `.crystal`) into a brand-new
 * workspace through the shared import path (`startImportJob`): the file opens
 * at once on its loading surface while the input is read in the background
 * and written in. Warnings are never shown, only counted (`import.warning`).
 * An importer is a small spec: read the input (`prepare`), then write it.
 */
import type { ImportSource } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import type { WorkspaceDoc } from '@repo/workspace';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import {
  registerImportedWorkspace,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import { handOffToEditor } from '@/features/workspace-runtime/documentHandoff';
import type { FailureAt } from './reportImportFailure';
import {
  startImportJob,
  type FillAttempt,
  type ImportJobDeps,
} from './startImportJob';

export type ImportIntoNewFileDeps = ImportJobDeps;

export type CreateFileDeps = Omit<
  ImportIntoNewFileDeps,
  'documents' | 'reference'
> & { readonly creationOrigin?: 'duplicate' };

export interface NewFileImport<Prepared> {
  readonly source: ImportSource;
  readonly creationOrigin?: 'welcome';
  readonly workspaceName: string;
  /** Refuses, before any file exists, what is known without reading the input. */
  admit?(): void;
  /** Reads the input up to what is written, in the background. */
  prepare(signal: AbortSignal): Promise<Prepared>;
  /** What a failure while preparing means. */
  readonly prepareFailure: FailureAt;
  /**
   * Writes the prepared content into the new file; answers its warnings.
   * The file may already hold the user's work, which the write must keep;
   * `untouchedPages` are the pages it was created with that nobody has
   * touched since, which the write may replace.
   */
  write(
    doc: WorkspaceDoc,
    prepared: Prepared,
    signal: AbortSignal,
    into: { readonly untouchedPages: readonly string[] },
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
  const started = await startImportJob(
    {
      source: spec.source,
      creationOrigin: spec.creationOrigin,
      workspaceName: spec.workspaceName,
      admit: spec.admit,
      holdsFile: true,
      fill: (attempt) => fill(spec, attempt),
    },
    deps,
  );
  return { ...started, warnings: [] };
}

async function fill<Prepared>(
  spec: NewFileImport<Prepared>,
  attempt: FillAttempt,
): Promise<void> {
  const { documents, signal, reached } = attempt;
  reached(attempt.hasLanded ? null : () => 'open-failed');
  const opened = await documents.open(attempt.ref, signal);
  let handedOff = false;
  try {
    if (!attempt.hasLanded) {
      reached(spec.prepareFailure);
      const prepared = await spec.prepare(signal);
      signal.throwIfAborted();
      reached(() => 'write-failed');
      // Write only for an owner still allowed to.
      attempt.assertAuthority();
      const warnings = await spec.write(opened.doc, prepared, signal, {
        untouchedPages: attempt.untouchedPages(opened.doc),
      });
      attempt.landed();
      observeWarnings(spec.source, warnings);
      // Saving what landed can fail; a retry saves it again, never rewrites it.
      reached(null);
    }
    signal.throwIfAborted();
    await opened.doc.flushPersistence();
    // The editor opens on the file next: keep it loaded until the editor holds it.
    handOffToEditor(opened, documents.lifetime);
    handedOff = true;
  } finally {
    if (!handedOff) await opened.close();
  }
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
    creationOrigin: deps.creationOrigin,
    populate: async (doc) => {
      warnings = await spec.write(doc, prepared, never, {
        untouchedPages: doc.getUserPages().map((page) => page.id),
      });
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
