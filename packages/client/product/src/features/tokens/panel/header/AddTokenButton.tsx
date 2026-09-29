import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';

/**
 * The primary "+ Token", at the end of the search row — the List's and the
 * Table's alike (the List | Table segment is its own row, `TokensViewSwitch`).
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
