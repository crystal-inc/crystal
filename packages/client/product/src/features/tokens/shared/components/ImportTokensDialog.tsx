import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { formatImportSummary } from '../domain/tokenFileFormats';
import type { TokenImportPreview } from '../operations/importExport';

interface ImportTokensDialogProps {
  readonly fileName: string;
  readonly preview: TokenImportPreview;
  readonly onMerge: () => void;
  readonly onReplace: () => void;
  readonly onCancel: () => void;
}

/**
 * The import preview (spec §4.7): what the file adds, and the choice between
 * Merge (beside the current Tokens) and Replace (instead of them). A mode the
 * preflight refused is disabled and says why.
 */
export function ImportTokensDialog({
  fileName,
  preview,
  onMerge,
  onReplace,
  onCancel,
}: ImportTokensDialogProps) {
  return (
    <Dialog
      open
      onClose={onCancel}
      ariaLabel='Import tokens'
      className='w-[360px] p-0'
    >
      <div className='flex flex-col gap-3 p-4'>
        <span className='text-label font-medium text-foreground'>
          Import tokens
        </span>
        <p className='text-label text-foreground'>
          <span className='text-foreground-muted'>{fileName}</span>
          <br />
          <b className='font-medium'>{formatImportSummary(preview.counts)}</b>
        </p>
        {preview.notices.length > 0 ? (
          <InlineNotice appearance='surface' severity='warning'>
            <ul className='list-disc pl-4'>
              {preview.notices.map((notice, index) => (
                <li key={`${index}:${notice}`}>{notice}</li>
              ))}
            </ul>
          </InlineNotice>
        ) : null}
        {preview.append.ok ? null : (
          <InlineNotice
            appearance='surface'
            severity='error'
            className='whitespace-pre-line'
          >
            {`Cannot merge: ${preview.append.error}`}
          </InlineNotice>
        )}
        {preview.replace.ok ? null : (
          <InlineNotice
            appearance='surface'
            severity='error'
            className='whitespace-pre-line'
          >
            {`Cannot replace: ${preview.replace.error}`}
          </InlineNotice>
        )}
        <p className='text-caption text-foreground-muted'>
          Merge adds these tokens to the current ones. Replace removes the
          current tokens, sets and themes.
        </p>
        <div className='flex justify-end gap-2'>
          <Button variant='ghost' onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!preview.append.ok} onClick={onMerge}>
            Merge
          </Button>
          <Button
            variant='destructive'
            disabled={!preview.replace.ok}
            onClick={onReplace}
          >
            Replace
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
