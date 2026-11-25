import {
  notify,
  subscribeCanvasToasters,
  type ToastHandle,
} from '@repo/ui-kit/feedback/notify';
import { RotateCw } from '@repo/ui-kit/icons';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { subscribeWebImportJobs, webImportJob } from '../core/webImportJobs';

/**
 * A website import into the open file that failed, shown on its canvas with a
 * retry. While it runs the file shows its loading screen instead (`WebImportGate`).
 */
export function WebImportNotice() {
  const doc = useWorkspaceDoc();
  return <WebImportToast key={doc.id} workspaceId={doc.id} />;
}

function WebImportToast({ workspaceId }: { workspaceId: string }) {
  useMountEffect(() => {
    const id = `web-import:${workspaceId}`;
    let shown: ToastHandle | null = null;
    const show = () => {
      const job = webImportJob(workspaceId);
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
      show();
    };
    show();
    const stopJobs = subscribeWebImportJobs(show);
    const stopCanvas = subscribeCanvasToasters(replace);
    return () => {
      stopJobs();
      stopCanvas();
      shown?.dismiss();
    };
  });
  return null;
}
