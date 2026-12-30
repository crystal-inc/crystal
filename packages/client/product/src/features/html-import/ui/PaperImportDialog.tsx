import { useState } from 'react';
import { DesignToolDialog } from '@/features/design-connections/ui/DesignToolDialog';
import type { DesignConnection } from '@/features/design-connections/useDesignConnection';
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
    </DesignToolDialog>
  );
}
