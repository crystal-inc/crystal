import { useSyncExternalStore, type ReactNode } from 'react';
import { subscribeWebImportJobs, webImportJob } from '../core/webImportJobs';

/**
 * A file a website is being imported into opens like any file, once the page
 * is in it: until then its route shows `importing` (the loading screen) in
 * place of the editor. A failed import lets the editor open on the empty file,
 * which offers the retry (`WebImportNotice`).
 */
export function WebImportGate({
  workspaceId,
  importing,
  children,
}: {
  readonly workspaceId: string;
  /** What the route shows while the page is imported, given its host. */
  readonly importing: (host: string) => ReactNode;
  readonly children: ReactNode;
}) {
  const job = useSyncExternalStore(subscribeWebImportJobs, () =>
    webImportJob(workspaceId),
  );
  return job?.status === 'importing' ? importing(job.host) : children;
}
