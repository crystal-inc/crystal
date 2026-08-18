import { X } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { TokenSetJsonView } from './TokenSetJsonView';

interface TokenSetJsonModalProps {
  open: boolean;
  /** The Set to render. `null` when no Set is selected. */
  setId: string | null;
  onClose: () => void;
}

/** Height of the surface — a JSON document is long, so the pane scrolls. */
const JSON_MODAL_STYLE = { height: 520 } as const;

/**
 * The JSON view's host: a centered modal reached from the panel's tools menu.
 *
 * The tools menu is where the whole-document Token verbs live, and reading a
 * Set as DTCG is one of them. Centered rather than anchored — this is a
 * document to read, not a control anchored to the row that opened it — so the
 * dialog takes no `anchor` and is therefore not draggable.
 */
export function TokenSetJsonModal({
  open,
  setId,
  onClose,
}: TokenSetJsonModalProps) {
  if (!open) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      closeOnOutsideClick
      glass={false}
      ariaLabel='Token JSON'
      className='flex w-[560px] max-w-[92vw] flex-col p-0'
      style={JSON_MODAL_STYLE}
    >
      <div className='flex shrink-0 items-center justify-between border-b border-[var(--panel-separator)] px-4 py-3'>
        <span className='text-title font-medium text-[var(--foreground)]'>
          JSON view
        </span>
        <button
          type='button'
          aria-label='Close'
          onClick={onClose}
          className='shrink-0 rounded-md p-1 text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
        >
          <X aria-hidden='true' size={14} />
        </button>
      </div>

      <TokenSetJsonView setId={setId} />
    </Dialog>
  );
}
