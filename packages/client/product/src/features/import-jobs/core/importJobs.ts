/**
 * Imports that fill a file after it was created. The file is created and
 * shown at once; its content is prepared meanwhile and lands when ready, even
 * after the user left the file. A failed import keeps the file and can be
 * retried.
 *
 * An in-flight work registry, keyed by workspace id. A job lives until it
 * lands, is cancelled, its owner's lifetime ends (the account it ran for),
 * or its file is deleted; whichever comes first stops a running attempt.
 * The import counts once: as succeeded once its content has landed, as failed
 * when it ends after a failed attempt, and as cancelled when it ends otherwise.
 */
import { describeFailure } from '@/shared/describeFailure';
import { observeProduct } from '@/features/product-analytics/core/observe';

export type ImportJob =
  | {
      readonly status: 'importing';
      /** The file's route shows its loading surface until the content is in. */
      readonly holdsFile: boolean;
    }
  | { readonly status: 'failed'; readonly message: string; retry(): void };

export interface ImportJobOwner {
  /** Ends with what the job ran for: the account's services, a hosted scope. */
  readonly signal?: AbortSignal;
  /** Calls `removed` once the file is deleted (`watchFileRemoval`); the job then goes. */
  readonly watchRemoval?: (removed: () => void) => () => void;
  /** The file's route shows its loading surface while an attempt runs. */
  readonly holdsFile?: boolean;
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
  /** `landed` marks the content in; a later attempt, told `hasLanded`, only finishes. */
  run: (
    signal: AbortSignal,
    landed: () => void,
    hasLanded: boolean,
  ) => Promise<void | 'abandoned'>,
  owner: ImportJobOwner = {},
): ImportJobHandle {
  let controller: AbortController | null = null;
  let ended = false;
  let contentLanded = false;
  let lastFailed = false;
  // Each job is counted once, by how it ended.
  const finish = (status: 'succeeded' | 'cancelled' | 'failed') => {
    if (ended) return;
    ended = true;
    observeProduct({ type: 'output', kind: 'import', status });
    controller?.abort(new DOMException('Import cancelled', 'AbortError'));
    owner.signal?.removeEventListener('abort', end);
    stopWatching?.();
    if (jobs.has(workspaceId)) publish(workspaceId, null);
  };
  const end = () => finish(lastFailed ? 'failed' : 'cancelled');
  const attempt = () => {
    if (ended) return;
    const current = new AbortController();
    controller = current;
    lastFailed = false;
    publish(workspaceId, {
      status: 'importing',
      holdsFile: owner.holdsFile === true,
    });
    const landed = () => {
      contentLanded = true;
    };
    run(current.signal, landed, contentLanded).then(
      (outcome) => {
        if (ended || current.signal.aborted) return;
        // The user took the import away: nothing landed.
        finish(outcome === 'abandoned' ? 'cancelled' : 'succeeded');
      },
      (error: unknown) => {
        if (ended || current.signal.aborted) return;
        console.error('Import failed:', error);
        lastFailed = true;
        publish(workspaceId, {
          status: 'failed',
          message: describeFailure(error, 'Import failed'),
          retry: attempt,
        });
      },
    );
  };
  const stopWatching = owner.watchRemoval?.(end);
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
