import { Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';

/**
 * The creation action, shared by List, Table, and set management: a compact
 * square beside the search field, so the field — not a filled button — leads
 * the header.
 */
export function AddTokenButton({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  return (
    <Tooltip label='Add token'>
      <button
        type='button'
        aria-label='Add token'
        onClick={(event) =>
          onCreate(
            event.currentTarget.getBoundingClientRect(),
            event.currentTarget,
          )
        }
        className='flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] bg-[var(--panel-input-bg)] text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
      >
        <Plus aria-hidden='true' size={14} strokeWidth={1.75} />
      </button>
    </Tooltip>
  );
}
