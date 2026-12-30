import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import type { DesignConnection } from '@/features/design-connections/useDesignConnection';
import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import type { PaperFileChoice } from '../paper/importPaperFile';
import { PaperFileList } from './PaperFileList';
import { usePaperFiles } from './usePaperFiles';

interface Props {
  connection: DesignConnection;
  onClose(): void;
  /** Answers whether an import started; the dialog stays open when none did. */
  onImport(files: readonly PaperFileChoice[]): Promise<boolean>;
}

/** Asks which files of the connected Paper account to import. */
export function PaperImportDialog({ connection, onClose, onImport }: Props) {
  const { signedOut, files, more, loading, problem, retry } =
    usePaperFiles(connection);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Another account may have come in since they were chosen.
  const choices = files.filter(({ id }) => chosen.has(id));

  const submit = async () => {
    if (busy || choices.length === 0) return;
    setBusy(true);
    const started = await onImport(
      choices.map(({ id, name }) => ({ file: id, name })),
    );
    setBusy(false);
    if (started) onClose();
  };

  return (
    <DashboardFormDialog
      title='Import from Paper'
      hint={
        signedOut
          ? 'Sign in to Paper to pick files from your account.'
          : more
            ? 'These are the latest files of the team open in Paper.'
            : undefined
      }
      aside={
        signedOut ? undefined : (
          <Button
            variant='ghost'
            disabled={busy}
            onClick={() => connection.connect()}
            className={cn(
              DASHBOARD_BUTTON_SHAPE_CLASS,
              '-ml-3 font-normal text-[var(--dashboard-text-tertiary)]',
            )}
          >
            Change account
          </Button>
        )
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        signedOut ? (
          <Button
            variant='primary'
            className={DASHBOARD_BUTTON_SHAPE_CLASS}
            onClick={() => connection.connect()}
          >
            Open Paper
          </Button>
        ) : (
          <DashboardSubmitButton disabled={choices.length === 0} busy={busy}>
            {choices.length > 1 ? `Import ${choices.length} files` : 'Import'}
          </DashboardSubmitButton>
        )
      }
    >
      {connection.problem ? (
        <InlineNotice appearance='surface' severity='error'>
          {connection.problem}
        </InlineNotice>
      ) : null}
      {signedOut ? null : (
        <>
          <EditorListSearch
            label='Search files'
            query={search}
            onQueryChange={setSearch}
            // In a column it would otherwise take the column's free height.
            className='flex-none'
          />
          <PaperFileList
            files={files}
            query={search}
            loading={loading}
            problem={problem}
            onRetry={retry}
            disabled={busy}
            chosen={chosen}
            onChoose={setChosen}
          />
        </>
      )}
    </DashboardFormDialog>
  );
}
