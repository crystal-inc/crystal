/**
 * The one way an import starts, whatever it reads (a web page, a `.fig`, a
 * `.penpot`, a `.crystal`): the file is created empty and the caller opens
 * it at once, while a job (`runImportJob`) fills it in the background. A
 * failure keeps the file and offers a retry; it is counted once, as a closed
 * code (`reportImportFailure`). The job ends with its owner (the account's
 * documents, a hosted scope) or once the file is deleted. A file the server
 * created whose setup then failed is filled the same way
 * (`registerFileForJob`). Each importer brings only how it fills the file.
 */
import type { ImportSource } from '@repo/api-contracts';
import type {
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceLocation,
  WorkspaceRef,
} from '@repo/workspace';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type {
  CommittedWorkspace,
  RegisterImportedWorkspaceOptions,
} from '@/features/workspace-catalog';
import { runImportJob } from './importJobs';
import { registerFileForJob } from './registerFileForJob';
import { watchFileRemoval } from './watchFileRemoval';
import { reportImportFailure, type FailureAt } from './reportImportFailure';

export interface ImportJobDeps {
  readonly beforeRegister?: () => void | Promise<void>;
  readonly hosted?: RegisterImportedWorkspaceOptions['hosted'];
  readonly assertCurrent?: () => void;
  readonly catalog: WorkspaceCatalog;
  /** The project the import lands in: every workspace belongs to one. */
  readonly location: WorkspaceLocation;
  /** Opens the created file to fill it, wherever the user is by then. */
  readonly documents: WorkspaceDocumentService;
  reference(workspaceId: string): WorkspaceRef;
  readonly generateId?: () => string;
  readonly now?: () => number;
}

export interface ImportJobSpec {
  readonly source: ImportSource;
  /** The onboarding file is imported using the Crystal format, but is not a user import. */
  readonly creationOrigin?: 'welcome';
  /** Who captured a web page: Crystal's service, or this device. */
  readonly engine?: 'crystal' | 'device';
  readonly workspaceName: string;
  /** Refuses before any file exists; a promise is awaited after `beforeRegister`. */
  admit?(): void | Promise<void>;
  /** The file's route shows its loading surface while an attempt runs. */
  readonly holdsFile: boolean;
  /** One attempt at filling the file; `'abandoned'` when the user took it away. */
  fill(attempt: FillAttempt): Promise<void | 'abandoned'>;
}

export interface FillAttempt {
  readonly ref: WorkspaceRef;
  readonly documents: WorkspaceDocumentService;
  readonly signal: AbortSignal;
  /** What a failure from here on means; `null`: not the import's. */
  reached(failure: FailureAt | null): void;
  /** The content is in the file: a retry only finishes. */
  landed(): void;
  readonly hasLanded: boolean;
  /** The pages the file was created with that nobody has touched since. */
  untouchedPages(doc: WorkspaceDoc): readonly string[];
  /** Throws once the owner may no longer write. */
  assertAuthority(): void;
}

export interface StartedImportJob {
  readonly committed?: CommittedWorkspace;
  /** The new workspace to navigate to. */
  readonly workspaceId: string;
  /** Release the held warm doc if the user abandons the import before opening it. */
  readonly dispose: () => void;
}

export async function startImportJob(
  spec: ImportJobSpec,
  deps: ImportJobDeps,
): Promise<StartedImportJob> {
  // The worker loads while the file is created.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  const admitted = spec.admit?.();
  // Awaited below; a refusal meanwhile is not unhandled.
  Promise.resolve(admitted).catch(() => {});
  await deps.beforeRegister?.();
  await admitted;
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  // Unknown when setup failed before it: then no page counts as untouched.
  let created: readonly CreatedPage[] = [];
  const { workspaceId, dispose, committed } = await registerFileForJob({
    hosted: deps.hosted,
    assertCurrent: deps.assertCurrent,
    catalog: deps.catalog,
    location: deps.location,
    generateId: deps.generateId,
    now: deps.now,
    workspaceName: spec.workspaceName,
    creationOrigin: spec.creationOrigin ?? spec.source,
    populate: async (doc) => {
      created = createdPages(doc);
    },
  });
  const ref = deps.reference(workspaceId);
  const hostedScope = deps.hosted?.runtime.scope;
  const owners = [deps.documents.lifetime, hostedScope?.signal].filter(
    (signal): signal is AbortSignal => signal !== undefined,
  );
  runImportJob(
    workspaceId,
    (signal, landed, hasLanded) =>
      reportImportFailure(
        signal,
        { source: spec.source, engine: spec.engine },
        (reached) =>
          spec.fill({
            ref,
            documents: deps.documents,
            signal,
            reached,
            landed,
            hasLanded,
            untouchedPages: (doc) => untouchedPages(doc, created),
            assertAuthority: () => hostedScope?.assertActive(),
          }),
      ),
    {
      holdsFile: spec.holdsFile,
      signal: owners.length > 0 ? AbortSignal.any(owners) : undefined,
      watchRemoval: watchFileRemoval({
        workspaceId,
        catalog: deps.catalog,
        location: deps.location,
        committed,
      }),
    },
  );
  return { workspaceId, dispose, committed };
}

/** A page as the file was created with it. */
interface CreatedPage {
  readonly id: string;
  readonly name: string;
  readonly background: string;
  readonly darkCanvasColor: string | null;
}

function createdPages(doc: WorkspaceDoc): readonly CreatedPage[] {
  return doc.getUserPages().map((page) => ({
    id: page.id,
    name: page.name,
    background: JSON.stringify(page.canvasBackground),
    darkCanvasColor: page.darkCanvasColor,
  }));
}

/** The created pages still as created: same name and background, no content. */
function untouchedPages(
  doc: WorkspaceDoc,
  created: readonly CreatedPage[],
): readonly string[] {
  const pages = new Map(doc.getUserPages().map((page) => [page.id, page]));
  return created
    .filter(({ id, name, background, darkCanvasColor }) => {
      const page = pages.get(id);
      return (
        page !== undefined &&
        page.name === name &&
        JSON.stringify(page.canvasBackground) === background &&
        page.darkCanvasColor === darkCanvasColor &&
        page.sceneGraph.getRootIds().length === 0
      );
    })
    .map(({ id }) => id);
}
