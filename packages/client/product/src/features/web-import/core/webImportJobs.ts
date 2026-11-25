/**
 * Web imports filling a file just created for them. The file is registered at
 * once and its route shows the file's loading screen while the page is
 * captured and written (`WebImportGate`); the import goes on when the user
 * leaves. A failed import keeps the empty file, which opens with a retry.
 *
 * An in-flight work registry, keyed by workspace id, for the app's lifetime.
 */
export type WebImportJob =
  | {
      readonly status: 'importing';
      /** What is being imported, as the loading screen names it. */
      readonly host: string;
    }
  | { readonly status: 'failed'; readonly host: string; retry(): void };

const jobs = new Map<string, WebImportJob>();
const listeners = new Set<() => void>();
const publish = (workspaceId: string, job: WebImportJob | null) => {
  if (job) jobs.set(workspaceId, job);
  else jobs.delete(workspaceId);
  for (const listener of listeners) listener();
};

export function runWebImportJob(
  workspaceId: string,
  host: string,
  run: () => Promise<void>,
): void {
  const attempt = () => {
    publish(workspaceId, { status: 'importing', host });
    run().then(
      () => publish(workspaceId, null),
      (error: unknown) => {
        console.error('Web import failed:', error);
        publish(workspaceId, { status: 'failed', host, retry: attempt });
      },
    );
  };
  attempt();
}

export function webImportJob(workspaceId: string): WebImportJob | undefined {
  return jobs.get(workspaceId);
}

export function subscribeWebImportJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
