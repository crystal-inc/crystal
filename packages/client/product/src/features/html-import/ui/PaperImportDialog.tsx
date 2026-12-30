import { useState, type ClipboardEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import {
  DIALOG_FIELD_CLASS,
  FORM_TEXT_AREA_CLASS,
} from '@/shared/components/form/fields';
import { LoadingStatus } from '@/shared/components/LoadingStatus';
import type { PaperFileChoice } from '../paper/importPaperFile';
import { usePaperConnection } from './usePaperConnection';
import { usePaperPaste } from './usePaperPaste';

interface Props {
  onClose(): void;
  /** Each answers whether an import started; the dialog stays open when none did. */
  onImportDesign(design: File): Promise<boolean>;
  onImportFiles(files: readonly PaperFileChoice[]): Promise<boolean>;
}

const LINK = /^(?:https?:\/\/)?app\.paper\.design\/file\/\S+$/i;

/**
 * Asks what to import from Paper: files of the connected account, or a design copied there. The
 * second works without an account.
 */
export function PaperImportDialog({
  onClose,
  onImportDesign,
  onImportFiles,
}: Props) {
  const connection = usePaperConnection();
  const pasted = usePaperPaste();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const connected = connection.state === 'connected';
  const design = pasted.text.trim() !== '';
  const link = LINK.test(search.trim()) ? search.trim() : null;
  const files: readonly PaperFileChoice[] = !connected
    ? []
    : [
        ...(link ? [{ file: link, name: null }] : []),
        ...connection.files
          .filter(({ id }) => chosen.has(id) && !link?.includes(id))
          .map(({ id, name }) => ({ file: id, name })),
      ];

  const submit = async () => {
    if (busy || !(design || files.length)) return;
    setBusy(true);
    const started = design
      ? await onImportDesign(pasted.file())
      : await onImportFiles(files);
    setBusy(false);
    if (started) onClose();
  };
  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /** In the search field: a design goes to its own field, anything else is searched for. */
  const pasteInSearch = (event: ClipboardEvent) => {
    if (pasted.paste(event)) return;
    const text = event.clipboardData.getData('text/plain');
    if (!/^\s*(?:<|import\s|export\s|\/\*)/.test(text)) return;
    event.preventDefault();
    pasted.write(text);
  };

  const wanted = search.trim().toLowerCase();
  const shown = connection.files.filter(({ name, folder }) =>
    `${folder ?? ''} ${name}`.toLowerCase().includes(wanted),
  );

  return (
    <DashboardFormDialog
      title='Import from Paper'
      hint={
        connected && !design
          ? connection.more
            ? 'These are the latest files of the team open in Paper. For any other, paste its link.'
            : 'Files of the team open in Paper. You can also paste a link, or a design copied in Paper.'
          : 'In Paper, select a frame, press ⌘C (Copy) and paste it here. Code from ⌥R (Copy as React CSS) works too.'
      }
      aside={
        connected ? (
          <Button
            variant='ghost'
            busy={connection.disconnecting}
            onClick={connection.disconnect}
          >
            Disconnect Paper
          </Button>
        ) : undefined
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <DashboardSubmitButton disabled={!(design || files.length)} busy={busy}>
          {!design && files.length > 1
            ? `Import ${files.length} files`
            : 'Import'}
        </DashboardSubmitButton>
      }
    >
      {connection.problem ? (
        <InlineNotice appearance='surface' severity='error'>
          {connection.problem}
        </InlineNotice>
      ) : null}
      {connection.state === 'disconnected' && !design ? (
        <>
          <Button variant='default' onClick={connection.connect}>
            {connection.waiting ? 'Open Paper again' : 'Connect Paper'}
          </Button>
          <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {connection.waiting
              ? 'Finish in your browser, then come back here.'
              : 'Pick whole files from your account, or paste a design below.'}
          </p>
        </>
      ) : null}
      {connected && !design ? (
        <>
          <input
            autoFocus
            type='text'
            aria-label='Search Paper files or paste a link'
            placeholder='Search files or paste a link'
            className={DIALOG_FIELD_CLASS}
            spellCheck={false}
            value={search}
            disabled={busy}
            onPaste={pasteInSearch}
            onChange={(event) => setSearch(event.target.value)}
          />
          {link ? null : connection.loading ? (
            <LoadingStatus label='Loading Paper files' />
          ) : connection.filesProblem ? (
            <InlineNotice appearance='surface' severity='error'>
              {connection.filesProblem}{' '}
              <button
                type='button'
                className='underline'
                onClick={connection.retryFiles}
              >
                Try again
              </button>
            </InlineNotice>
          ) : (
            <ul
              aria-label='Paper files'
              className='flex max-h-60 flex-col overflow-y-auto'
            >
              {shown.map(({ id, name, folder }) => (
                <li key={id}>
                  <label className='flex h-8 items-center gap-2 rounded-lg px-2 text-label hover:bg-app-control-hover'>
                    <input
                      type='checkbox'
                      checked={chosen.has(id)}
                      disabled={busy}
                      onChange={() => toggle(id)}
                    />
                    <span className='min-w-0 flex-1 truncate'>{name}</span>
                    {folder ? (
                      <span className='max-w-32 truncate text-[var(--dashboard-text-tertiary)]'>
                        {folder}
                      </span>
                    ) : null}
                  </label>
                </li>
              ))}
              {shown.length === 0 ? (
                <li className='px-2 py-1 text-label text-[var(--dashboard-text-tertiary)]'>
                  No files found.
                </li>
              ) : null}
            </ul>
          )}
        </>
      ) : (
        <textarea
          autoFocus
          aria-label='Design copied from Paper'
          className={`${FORM_TEXT_AREA_CLASS} h-36 resize-none font-mono`}
          spellCheck={false}
          value={pasted.text}
          disabled={busy}
          onPaste={(event) => pasted.paste(event)}
          onChange={(event) =>
            // The names are only a label of the pasted layers: changing them starts over.
            pasted.write(pasted.isLayers ? '' : event.target.value)
          }
        />
      )}
    </DashboardFormDialog>
  );
}
