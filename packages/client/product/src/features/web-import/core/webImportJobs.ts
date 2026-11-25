/**
 * Web imports that fill a file after it opened. A file is created and shown at
 * once; its page is captured meanwhile and lands when ready, even after the
 * user left the file. A failed import keeps the file and can be retried.
 *
 * An in-flight work registry, keyed by workspace id. A job lives until it
 * lands, is cancelled, its owner's lifetime ends (the account it ran for),
 * or its file is deleted; whichever comes first stops a running attempt.
 */
import type { WorkspaceCatalog, WorkspaceId } from '@repo/workspace';

export type WebImportJob =
  | { readonly status: 'importing' }
  | { readonly status: 'failed'; retry(): void };

export interface WebImportJobOwner {
  /** Ends with what the job ran for: the account's services, a hosted scope. */
  readonly signal?: AbortSignal;
  /** Where the file is listed; the job goes once the file is deleted. */
  readonly catalog?: Pick<WorkspaceCatalog, 'getWorkspace' | 'subscribe'>;
}

export interface WebImportJobHandle {
  /** Stop the job: a running attempt is aborted and nothing is kept. */
  cancel(): void;
}

const jobs = new Map<string, WebImportJob>();
const listeners = new Set<() => void>();
const publish = (workspaceId: string, job: WebImportJob | null) => {
  if (job) jobs.set(workspaceId, job);
  else jobs.delete(workspaceId);
  for (const listener of listeners) listener();
};

export function runWebImportJob(
  workspaceId: string,
  run: (signal: AbortSignal) => Promise<void>,
  owner: WebImportJobOwner = {},
): WebImportJobHandle {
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
    publish(workspaceId, { status: 'importing' });
    run(current.signal).then(
      () => {
        if (ended || current.signal.aborted) return;
        end();
      },
      (error: unknown) => {
        if (ended || current.signal.aborted) return;
        console.error('Web import failed:', error);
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

export function webImportJob(workspaceId: string): WebImportJob | undefined {
  return jobs.get(workspaceId);
}

export function subscribeWebImportJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
