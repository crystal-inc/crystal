import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';

/**
 * The primary creation action, shared by List, Table, and set management.
 */
export function AddTokenButton({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  return (
    <Button
      variant='primary'
      className='h-[30px] shrink-0'
      icon={<Plus aria-hidden='true' size={12} strokeWidth={1.5} />}
      aria-label='Add token'
      onClick={(event) =>
        onCreate(
          event.currentTarget.getBoundingClientRect(),
          event.currentTarget,
        )
      }
    >
      Add token
    </Button>
  );
}
