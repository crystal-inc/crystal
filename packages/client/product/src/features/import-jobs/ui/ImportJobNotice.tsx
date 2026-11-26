import {
  notify,
  subscribeCanvasToasters,
  type ToastHandle,
} from '@repo/ui-kit/feedback/notify';
import { RotateCw } from '@repo/ui-kit/icons';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  importJob,
  subscribeImportJobs,
  type ImportJob,
} from '../core/importJobs';

/**
 * An import into the open file that failed, shown on its canvas with a retry.
 * While it runs, the canvas says so (a web page's frame skeleton) or the file
 * waits on its loading surface.
 */
export function ImportJobNotice() {
  const doc = useWorkspaceDoc();
  return <ImportJobToast key={doc.id} workspaceId={doc.id} />;
}

function ImportJobToast({ workspaceId }: { workspaceId: string }) {
  useMountEffect(() => {
    const id = `import:${workspaceId}`;
    let shown: ToastHandle | null = null;
    let seen: ImportJob | undefined;
    const show = () => {
      const job = importJob(workspaceId);
      // Every job publish reaches here; only this file's own change does anything.
      if (job === seen) return;
      seen = job;
      if (!job || job.status === 'importing') {
        shown?.dismiss();
        shown = null;
        return;
      }
      shown = notify('Import failed', {
        id,
        placement: 'canvas',
        severity: 'error',
        durationMs: 0,
        button: {
          text: 'Retry import',
          icon: RotateCw,
          action: () => {
            job.retry();
            return false;
          },
        },
      });
    };
    // A lasting toast moves when the canvas comes or goes.
    const replace = () => {
      shown?.dismiss();
      shown = null;
      seen = undefined;
      show();
    };
    show();
    const stopJobs = subscribeImportJobs(show);
    const stopCanvas = subscribeCanvasToasters(replace);
    return () => {
      stopJobs();
      stopCanvas();
      shown?.dismiss();
    };
  });
  return null;
}
