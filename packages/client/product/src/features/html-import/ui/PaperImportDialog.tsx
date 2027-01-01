import { useState } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { DesignToolDialog } from '@/features/design-connections/ui/DesignToolDialog';
import type { DesignConnection } from '@/features/design-connections/queries/useDesignConnection';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import { describeFailure } from '@/shared/describeFailure';
import type { PaperFileChoice } from '../paper/importPaperFile';
import { PaperFileList } from './PaperFileList';
import { usePaperFiles } from '../queries/usePaperFiles';
import { useSpendPaperCalls } from './useSpendPaperCalls';

interface Props {
  connection: DesignConnection;
  onClose(): void;
  /** Answers whether an import started; the dialog stays open when none did. */
  onImport(files: readonly PaperFileChoice[]): Promise<boolean>;
}

/** Asks which files of the connected Paper account to import. */
export function PaperImportDialog({ connection, onClose, onImport }: Props) {
  const { signedOut, files, more, free, loading, problem, retry } =
    usePaperFiles(connection);
  const calls = useSpendPaperCalls();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Another account may have come in since they were chosen.
  const choices = files.filter(({ id }) => chosen.has(id));

  const submit = async () => {
    if (busy || choices.length === 0) return;
    setBusy(true);
    setFailure(null);
    try {
      const agreed = free
        ? await calls.ask(choices)
        : choices.map(({ id, name }) => ({ file: id, name }));
      if (agreed && (await onImport(agreed))) onClose();
    } catch (error) {
      setFailure(describeFailure(error, 'Could not read this file'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DesignToolDialog
        connection={connection}
        connected={!signedOut}
        signInFirst={signedOut}
        hint={
          more
            ? 'These are the latest files of the team open in Paper.'
            : undefined
        }
        count={choices.length}
        busy={busy}
        onClose={onClose}
        onSubmit={() => void submit()}
      >
        {failure ? (
          <InlineNotice appearance='surface' severity='error'>
            {failure}
          </InlineNotice>
        ) : null}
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
          onChoose={(ids) => {
            setChosen(ids);
            setFailure(null);
          }}
        />
      </DesignToolDialog>
      {calls.element}
    </>
  );
}
