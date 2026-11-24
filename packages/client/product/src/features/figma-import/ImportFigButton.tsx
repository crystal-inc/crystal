import type { ReactNode } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import { useImportFigFileMutation } from './mutations/useImportFigFileMutation';
interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  children?: ReactNode;
}
export function ImportFigButton({
  onImported,
  location,
  origin,
  disabled = false,
  children = 'Import .fig',
}: Props) {
  const {
    begin,
    run,
    failed,
    pending,
    incomplete,
    busy,
    isPending,
    accept,
    discardPending,
    another,
    triggerRef,
  } = useImportFigFileMutation(
    location,
    origin,
    onImported,
    disabled,
    (error) => {
      console.error('.fig import error:', error);
      notifyFailure(error, 'Import failed');
    },
  );
  const pick = async () => {
    const attempt = begin();
    if (!attempt) return;
    try {
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Figma', extensions: ['fig'] }],
      });
      attempt.assertOwned();
      if (!files) {
        discardPending();
        return;
      }
      const file = await files[0].toFile();
      attempt.assertOwned();
      await run(attempt, file);
    } catch (error) {
      failed(attempt, error);
    }
  };
  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        ref={triggerRef}
        disabled={disabled || busy || !!incomplete}
        onClick={() => void pick()}
      >
        {isPending ? 'Importing…' : children}
      </Button>
      {busy ? (
        <Button variant='ghost' onClick={discardPending}>
          Cancel import
        </Button>
      ) : null}
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Import another file'
          onAnother={another}
        />
      ) : null}
      {pending ? (
        // An import's outcome: keeps a closed import menu showing it.
        <div data-import-outcome className='flex flex-col gap-2'>
          <ImportWarningsSummary />
          <div className='flex items-center justify-end gap-2'>
            <Button variant='ghost' onClick={discardPending}>
              Dismiss
            </Button>
            <Button variant='primary' disabled={disabled} onClick={accept}>
              Open file
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
