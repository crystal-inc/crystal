import { X } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import {
  DismissHoldContext,
  useDismissHoldOwner,
} from '@/shared/overlays/dismissHold';
import {
  useActiveTokenSet,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';
import { TokenSetsSection } from '../views/TokenSetsSection';

interface ManageSetsDialogProps {
  readonly open: boolean;
  readonly anchor: { x: number; y: number } | undefined;
  readonly onClose: () => void;
}

/**
 * The temporary home of Set management (spec §11) until the Table view ships.
 *
 * It hosts the same `TokenSetsSection` the panel carried — create, rename,
 * reorder, status, delete — and a row click answers the question the List asks
 * of a Set: narrow the list to it, and remember it as the Set last authored into.
 *
 * A non-modal anchored `Dialog`, not a `Popover`: the rows open portalled menus
 * and rename inputs that a Popover's outside press would dismiss.
 */
export function ManageSetsDialog({
  open,
  anchor,
  onClose,
}: ManageSetsDialogProps) {
  const { activeSetId, selectSet } = useActiveTokenSet();
  const { filterSetId, setFilter } = useTokenSetFilter();
  const show = (setId: string) => {
    setFilter(setId);
    selectSet(setId);
  };

  // A Set row's delete confirmation opens over this dialog and holds it, so
  // one Escape answers the confirmation without also closing Manage sets.
  const dismissHold = useDismissHoldOwner();

  return (
    <Dialog
      open={open}
      onClose={dismissHold.guard(onClose)}
      anchor={anchor}
      ariaLabel='Manage sets'
      className='w-[300px] p-0'
    >
      <DismissHoldContext value={dismissHold.hold}>
        {/* `data-dialog-header` is the ui-kit Dialog's drag handle selector. */}
        <div
          data-dialog-header
          className='flex h-9 items-center justify-between px-3'
        >
          <span className='text-label font-medium text-foreground'>
            Manage sets
          </span>
          <button
            type='button'
            aria-label='Close Manage sets'
            onClick={onClose}
            className='flex h-5 w-5 items-center justify-center rounded-md text-foreground-muted hover:bg-surface-hover'
          >
            <X aria-hidden='true' size={12} />
          </button>
        </div>
        <div className='max-h-[420px] overflow-y-auto'>
          <TokenSetsSection
            activeSetId={filterSetId ?? activeSetId}
            onSelectSet={show}
          />
        </div>
      </DismissHoldContext>
    </Dialog>
  );
}
