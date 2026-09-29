import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';

/**
 * The primary "+ Token", at the end of the search row. The List | Table
 * segment gets its own row back when the Table view ships (stage 3).
 */
export function AddTokenButton({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect) => void;
}) {
  return (
    <Button
      variant='primary'
      className='h-7 shrink-0'
      icon={<Plus aria-hidden='true' size={12} strokeWidth={1.5} />}
      aria-label='Add token'
      onClick={(event) => onCreate(event.currentTarget.getBoundingClientRect())}
    >
      Token
    </Button>
  );
}
