import { useSyncExternalStore } from 'react';
import { LastingToast } from '@repo/ui-kit/feedback/LastingToast';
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
    <LastingToast
      key={`${doc.id}:${job.status}`}
      id={`import:${doc.id}`}
      message='Import failed'
      options={{
        placement: 'canvas',
        severity: 'error',
        button: {
          text: 'Retry import',
          icon: RotateCw,
          action: () => {
            const current = importJob(doc.id);
            if (current?.status === 'failed') current.retry();
            return false;
          },
        },
      }}
    />
  );
}
