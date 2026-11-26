import { useSyncExternalStore, type ReactNode } from 'react';
import { importJob, subscribeImportJobs } from '../core/importJobs';

/**
 * A file an import holds opens like any file once its content is in: from the
 * job's own successful open until then its route shows `importing` (the
 * file's loading surface) in place of the editor, so the editor's own open and
 * connection states stay visible before it. A failed import lets the editor
 * open on the file, which offers the retry (`ImportJobNotice`).
 */
export function ImportJobGate({
  workspaceId,
  importing,
  children,
}: {
  readonly workspaceId: string;
  readonly importing: ReactNode;
  readonly children: ReactNode;
}) {
  const holds = useSyncExternalStore(subscribeImportJobs, () => {
    const job = importJob(workspaceId);
    return job?.status === 'importing' && job.holdsFile;
  });
  return holds ? importing : children;
}
