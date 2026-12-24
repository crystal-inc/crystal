import { useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { notifyRetryableFailure } from '@/shared/notifyFailure';
import { RotateCw } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { importJob, subscribeImportJobs } from '../core/importJobs';

/**
 * An import into the open file that failed, shown on its canvas with a retry.
 * While it runs, the canvas says so (a web page's frame skeleton) or the file
 * waits on its loading surface.
 */
export function ImportJobNotice() {
  const doc = useWorkspaceDoc();
  const job = useSyncExternalStore(subscribeImportJobs, () =>
    importJob(doc.id),
  );
  if (!job || job.status === 'importing') return null;
  return (
    <ImportFailure key={doc.id} documentId={doc.id} message={job.message} />
  );
}

function ImportFailure({
  documentId,
  message,
}: {
  documentId: string;
  message: string;
}) {
  useMountEffect(() => {
    const toast = notifyRetryableFailure(message, {
      id: `import:${documentId}`,
      placement: 'canvas',
      button: {
        text: 'Retry import',
        icon: RotateCw,
        action: () => {
          const current = importJob(documentId);
          if (current?.status === 'failed') current.retry();
          return false;
        },
      },
    });
    return () => toast.dismiss();
  });
  return null;
}
