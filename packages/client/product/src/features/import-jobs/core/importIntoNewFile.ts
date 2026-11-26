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
import { handOffToEditor } from '@/features/workspace-runtime/documentHandoff';
import { watchFileRemoval } from './watchFileRemoval';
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
  // The worker loads while the file is created.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  spec.admit?.();
  await deps.beforeRegister?.();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  // Unknown when setup failed before it: then no page counts as untouched.
  let created: readonly CreatedPage[] = [];
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    hosted: deps.hosted,
    assertCurrent: deps.assertCurrent,
    catalog: deps.catalog,
    location: deps.location,
    generateId: deps.generateId,
    now: deps.now,
    workspaceName: spec.workspaceName,
    populate: async (doc) => {
      created = createdPages(doc);
    },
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
  runImportJob(
    workspaceId,
    (signal, hold, landed) =>
      reportImportFailure(signal, { source: spec.source }, (reached) =>
        fill(spec, deps.documents, ref, signal, {
          created,
          reached,
          hold,
          wrote: landed,
          assertAuthority: () => hostedScope?.assertActive(),
        }),
      ),
    {
      signal: owners.length > 0 ? AbortSignal.any(owners) : undefined,
      watchRemoval: watchFileRemoval({
        workspaceId,
        catalog: deps.catalog,
        location: deps.location,
        committed,
      }),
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
    readonly created: readonly CreatedPage[];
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
  let handedOff = false;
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
      untouchedPages: untouchedPages(opened.doc, attempt.created),
    });
    attempt.wrote();
    signal.throwIfAborted();
    await opened.doc.flushPersistence();
    // The editor opens on the file next: keep it loaded until the editor holds it.
    handOffToEditor(opened, documents.lifetime);
    handedOff = true;
  } finally {
    if (!handedOff) await opened.close();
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
      warnings = await spec.write(doc, prepared, never, {
        untouchedPages: doc.getPages().map((page) => page.id),
      });
    },
  });
  observeWarnings(spec.source, warnings);
  return { ...created, warnings };
}

/** A page as the file was created with it. */
interface CreatedPage {
  readonly id: string;
  readonly name: string;
  readonly background: string;
}

function createdPages(doc: WorkspaceDoc): readonly CreatedPage[] {
  return doc.getPages().map((page) => ({
    id: page.id,
    name: page.name,
    background: JSON.stringify(page.canvasBackground),
  }));
}

/** The created pages still as created: same name and background, no content. */
function untouchedPages(
  doc: WorkspaceDoc,
  created: readonly CreatedPage[],
): readonly string[] {
  const pages = new Map(doc.getPages().map((page) => [page.id, page]));
  return created
    .filter(({ id, name, background }) => {
      const page = pages.get(id);
      return (
        page !== undefined &&
        page.name === name &&
        JSON.stringify(page.canvasBackground) === background &&
        page.sceneGraph.getRootIds().length === 0
      );
    })
    .map(({ id }) => id);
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
