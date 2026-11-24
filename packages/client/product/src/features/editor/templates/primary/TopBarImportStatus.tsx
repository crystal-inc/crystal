import { Loader2, RotateCw } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWebImportJob } from '@/features/web-import/hooks/useWebImportJob';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from './topBarStyles';

/** A website still being imported into this file, or the import that failed. */
export function TopBarImportStatus() {
  const doc = useWorkspaceDoc();
  const job = useWebImportJob(doc.id);
  if (!job) return null;
  return (
    <div className='pointer-events-auto flex h-full shrink-0 items-center gap-1.5'>
      {job.status === 'importing' ? (
        <Loader2
          aria-hidden='true'
          size={12}
          className='animate-spin text-foreground-muted'
        />
      ) : null}
      <p
        role='status'
        className='whitespace-nowrap text-label font-medium text-foreground-muted'
      >
        {job.status === 'importing' ? 'Importing website…' : 'Import failed'}
      </p>
      {job.status === 'failed' ? (
        <button
          type='button'
          aria-label='Retry import'
          onClick={job.retry}
          className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
        >
          <RotateCw aria-hidden='true' size={12} />
        </button>
      ) : null}
    </div>
  );
}
