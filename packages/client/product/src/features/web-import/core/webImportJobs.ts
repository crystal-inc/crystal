/**
 * Web imports that fill a file after it opened. A file is created and shown at
 * once; its page is captured meanwhile and lands when ready, even after the
 * user left the file. A failed import keeps the file and can be retried.
 *
 * An in-flight work registry, keyed by workspace id, for the app's lifetime.
 */
export type WebImportJob =
  | { readonly status: 'importing' }
  | { readonly status: 'failed'; retry(): void };

const jobs = new Map<string, WebImportJob>();
const listeners = new Set<() => void>();
const publish = (workspaceId: string, job: WebImportJob | null) => {
  if (job) jobs.set(workspaceId, job);
  else jobs.delete(workspaceId);
  for (const listener of listeners) listener();
};

export function runWebImportJob(
  workspaceId: string,
  run: () => Promise<void>,
): void {
  const attempt = () => {
    publish(workspaceId, { status: 'importing' });
    run().then(
      () => publish(workspaceId, null),
      (error: unknown) => {
        console.error('Web import failed:', error);
        publish(workspaceId, { status: 'failed', retry: attempt });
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
