import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useDesignConnection } from '@/features/design-connections/useDesignConnection';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { FORM_TEXT_AREA_CLASS } from '@/shared/components/form/fields';
import type { LinkedFigmaFile } from '../importFigmaLink';
import { useFigmaLinks } from './useFigmaLinks';

interface Props {
  onClose(): void;
  /** Answers whether an import started; the dialog stays open when none did. */
  onImport(files: readonly LinkedFigmaFile[]): Promise<boolean>;
  onChooseFile(): void;
}

/** Asks what to import from Figma: links, read through the connected account, or a `.fig` file. */
export function FigmaImportDialog({ onClose, onImport, onChooseFile }: Props) {
  const connection = useDesignConnection('figma');
  const connected = connection.state === 'connected';
  const pasted = useFigmaLinks(connected);
  const [busy, setBusy] = useState(false);
  const files = connected
    ? pasted.links.flatMap(({ file }) => (file ? [file] : []))
    : [];
  // Importing closes the window, so it waits for every link.
  const ready = files.length > 0 && !pasted.checking;

  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    const started = await onImport(files);
    setBusy(false);
    if (started) onClose();
  };

  return (
    <DashboardFormDialog
      title='Import from Figma'
      hint={
        connected
          ? 'Paste links to Figma files, one per line. A link to a page or a frame imports only that.'
          : 'Connect your account to import files by their links, or choose a .fig file.'
      }
      aside={
        connected ? (
          <Button
            variant='ghost'
            busy={connection.disconnecting}
            onClick={connection.disconnect}
          >
            Disconnect Figma
          </Button>
        ) : undefined
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <DashboardSubmitButton disabled={!ready} busy={busy}>
          {files.length > 1 ? `Import ${files.length} files` : 'Import'}
        </DashboardSubmitButton>
      }
    >
      {connection.problem ? (
        <InlineNotice appearance='surface' severity='error'>
          {connection.problem}
        </InlineNotice>
      ) : null}
      {connected ? (
        <>
          <textarea
            autoFocus
            aria-label='Links to Figma files'
            placeholder='https://www.figma.com/design/…'
            className={`${FORM_TEXT_AREA_CLASS} h-24 resize-none`}
            spellCheck={false}
            value={pasted.text}
            disabled={busy}
            onChange={(event) => pasted.write(event.target.value)}
          />
          {pasted.unknown ? (
            <p className='px-2 text-label text-[var(--dashboard-text-tertiary)]'>
              There is no link to a Figma design file here.
            </p>
          ) : null}
          {pasted.links.length > 0 ? (
            <ul
              aria-label='Figma files'
              className='flex max-h-40 flex-col overflow-y-auto'
            >
              {pasted.links.map(({ link, file, problem }) => (
                <li
                  key={link}
                  className='flex min-h-8 items-center gap-2 px-2 py-1 text-label'
                >
                  <span className='min-w-0 flex-1 truncate'>
                    {file?.name ?? link}
                  </span>
                  <span className='max-w-56 text-[var(--dashboard-text-tertiary)]'>
                    {problem ??
                      (!file
                        ? 'Checking…'
                        : file.nodeId
                          ? 'Linked part'
                          : 'Whole file')}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : connection.state === 'disconnected' ? (
        <>
          <Button variant='default' onClick={() => connection.connect()}>
            {connection.waiting ? 'Open Figma again' : 'Connect Figma'}
          </Button>
          {connection.waiting ? (
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              Finish in your browser, then come back here.
            </p>
          ) : null}
        </>
      ) : null}
      <Button variant='ghost' disabled={busy} onClick={onChooseFile}>
        Choose a .fig file
      </Button>
    </DashboardFormDialog>
  );
}
