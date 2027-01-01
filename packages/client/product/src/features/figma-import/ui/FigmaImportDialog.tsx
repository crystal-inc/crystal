import {
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { DesignToolDialog } from '@/features/design-connections/ui/DesignToolDialog';
import type { DesignConnection } from '@/features/design-connections/queries/useDesignConnection';
import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { FORM_FIELD_CLASS } from '@/shared/components/form/fields';
import type { LinkedFigmaFile } from '../importFigmaLink';
import { useFigmaLinks, type FigmaLink } from '../queries/useFigmaLinks';

interface Props {
  connection: DesignConnection;
  onClose(): void;
  /** Answers whether an import started; the dialog stays open when none did. */
  onImport(files: readonly LinkedFigmaFile[]): Promise<boolean>;
  onChooseFile(): void;
}

/**
 * Asks what to import from Figma: files and frames by their links, since Figma lists an account's
 * files to no app like ours, or a `.fig` file. Without an account the import starts with Figma's
 * sign-in and goes on by itself after it.
 */
export function FigmaImportDialog({
  connection,
  onClose,
  onImport,
  onChooseFile,
}: Props) {
  const { links, add, remove, checking, ended, lookUp } = useFigmaLinks(
    connection.state === 'connected',
  );
  const connected = connection.state === 'connected' && !ended;
  const open = useRef(true);
  useMountEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  });
  const [text, setText] = useState('');
  /** What was entered has no link in it. */
  const [unknown, setUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const files = links.flatMap(({ file }) => (file ? [file] : []));

  const write = (next: string) => {
    setText(next);
    setUnknown(false);
  };
  const paste = (event: ClipboardEvent) => {
    if (!add(event.clipboardData.getData('text/plain'))) return;
    event.preventDefault();
    write('');
  };
  /** Answers whether there was anything typed to add. */
  const addTyped = () => {
    if (!text.trim()) return false;
    if (add(text)) write('');
    else setUnknown(true);
    return true;
  };
  // By itself Enter does nothing while the window has nothing to import yet.
  const enter = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && addTyped()) event.preventDefault();
  };
  const submit = async () => {
    if (addTyped()) return;
    // Importing closes the window, so it waits for every link.
    if (busy || links.length === 0) return;
    if (!connected) {
      connection.connect((letIn) => {
        if (letIn && open.current) void importLinks();
      });
      return;
    }
    if (!checking && files.length > 0) await run(files);
  };
  const run = async (chosen: readonly LinkedFigmaFile[]) => {
    setBusy(true);
    const started = await onImport(chosen);
    setBusy(false);
    if (started) onClose();
  };
  /** Where a link opens nothing, the user decides what to do about it. */
  const importLinks = async () => {
    setBusy(true);
    const found = await lookUp();
    setBusy(false);
    if (found && open.current) await run(found);
  };

  return (
    <DesignToolDialog
      connection={connection}
      connected={connected}
      hint={
        unknown
          ? 'There is no link to a Figma design file here.'
          : links.length === 0
            ? 'Copy a link to a file, page or frame in Figma and paste it here.'
            : connected
              ? undefined
              : connection.waiting
                ? 'Finish in your browser, then come back here.'
                : 'Figma asks you to sign in first, then the import starts.'
      }
      count={connected ? files.length : links.length}
      waiting={connected && checking}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className='flex gap-1.5'>
        <input
          autoFocus
          type='text'
          aria-label='Link to a Figma file'
          aria-invalid={unknown || undefined}
          placeholder='Paste a Figma link'
          className={cn(FORM_FIELD_CLASS, 'flex-1')}
          spellCheck={false}
          autoComplete='off'
          value={text}
          disabled={busy}
          onPaste={paste}
          onKeyDown={enter}
          onChange={(event) => write(event.target.value)}
        />
        <Button
          disabled={busy}
          onClick={onChooseFile}
          className={cn(
            DASHBOARD_BUTTON_SHAPE_CLASS,
            'shrink-0 font-normal text-[var(--editor-list-text)]',
          )}
        >
          Import .fig
        </Button>
      </div>
      {links.length > 0 ? (
        <ul
          aria-label='Figma files'
          className='-mx-2 flex max-h-[268px] flex-col gap-px overflow-y-auto overscroll-contain'
        >
          {links.map((link) => (
            <LinkRow
              key={link.link}
              link={link}
              connected={connected}
              disabled={busy}
              onRemove={() => remove(link)}
            />
          ))}
        </ul>
      ) : null}
    </DesignToolDialog>
  );
}

function LinkRow({
  link: { link, file, problem },
  connected,
  disabled,
  onRemove,
}: {
  link: FigmaLink;
  connected: boolean;
  disabled: boolean;
  onRemove(): void;
}) {
  const name = file?.name ?? link;
  return (
    <li className='flex shrink-0 items-center gap-2.5 rounded-[8px] py-1.5 pr-1.5 pl-2 text-[13px] leading-5 text-[var(--dashboard-text)] transition-colors hover:bg-[var(--dashboard-hover)]'>
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate'>{name}</span>
        {connected ? (
          <span className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {problem ??
              (!file
                ? 'Checking…'
                : file.nodeId
                  ? 'Linked part'
                  : 'Whole file')}
          </span>
        ) : null}
      </span>
      <button
        type='button'
        aria-label={`Remove ${name}`}
        disabled={disabled}
        onClick={onRemove}
        className='flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--dashboard-text-tertiary)] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
      >
        <X aria-hidden='true' size={14} strokeWidth={1.5} />
      </button>
    </li>
  );
}
