/**
 * Imports that fill a file after it was created. The file is created and
 * shown at once; its content is prepared meanwhile and lands when ready, even
 * after the user left the file. A failed import keeps the file and can be
 * retried.
 *
 * An in-flight work registry, keyed by workspace id. A job lives until it
 * lands, is cancelled, its owner's lifetime ends (the account it ran for),
 * or its file is deleted; whichever comes first stops a running attempt.
 * The import counts as succeeded once its content has landed.
 */
import type { WorkspaceCatalog, WorkspaceId } from '@repo/workspace';
import { observeProduct } from '@/features/product-analytics/core/observe';

export type ImportJob =
  | {
      readonly status: 'importing';
      /** The file's route shows its loading surface (from `hold` until the content is in). */
      readonly holdsFile: boolean;
    }
  | { readonly status: 'failed'; retry(): void };

export interface ImportJobOwner {
  /** Ends with what the job ran for: the account's services, a hosted scope. */
  readonly signal?: AbortSignal;
  /** Where the file is listed; the job goes once the file is deleted. */
  readonly catalog?: Pick<WorkspaceCatalog, 'getWorkspace' | 'subscribe'>;
}

export interface ImportJobHandle {
  /** Stop the job: a running attempt is aborted and nothing is kept. */
  cancel(): void;
}

const jobs = new Map<string, ImportJob>();
const listeners = new Set<() => void>();
const publish = (workspaceId: string, job: ImportJob | null) => {
  if (job) jobs.set(workspaceId, job);
  else jobs.delete(workspaceId);
  for (const listener of listeners) listener();
};

export function runImportJob(
  workspaceId: string,
  /** `hold` keeps the file on its loading surface for the rest of the attempt. */
  run: (signal: AbortSignal, hold: () => void) => Promise<void>,
  owner: ImportJobOwner = {},
): ImportJobHandle {
  let controller: AbortController | null = null;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    controller?.abort(new DOMException('Import cancelled', 'AbortError'));
    owner.signal?.removeEventListener('abort', end);
    stopCatalog?.();
    if (jobs.has(workspaceId)) publish(workspaceId, null);
  };
  const attempt = () => {
    if (ended) return;
    const current = new AbortController();
    controller = current;
    publish(workspaceId, { status: 'importing', holdsFile: false });
    const hold = () => {
      if (!ended && controller === current && !current.signal.aborted)
        publish(workspaceId, { status: 'importing', holdsFile: true });
    };
    run(current.signal, hold).then(
      () => {
        if (ended || current.signal.aborted) return;
        observeProduct({ type: 'output', kind: 'import', status: 'succeeded' });
        end();
      },
      (error: unknown) => {
        if (ended || current.signal.aborted) return;
        console.error('Import failed:', error);
        publish(workspaceId, { status: 'failed', retry: attempt });
      },
    );
  };
  const stopCatalog = owner.catalog?.subscribe(() => {
    owner.catalog!.getWorkspace(workspaceId as WorkspaceId).then(
      (workspace) => {
        if (!workspace || workspace.trashedAt !== null) end();
      },
      () => {},
    );
  });
  owner.signal?.addEventListener('abort', end, { once: true });
  if (owner.signal?.aborted) end();
  else attempt();
  return { cancel: end };
}

export function importJob(workspaceId: string): ImportJob | undefined {
  return jobs.get(workspaceId);
}

export function subscribeImportJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
