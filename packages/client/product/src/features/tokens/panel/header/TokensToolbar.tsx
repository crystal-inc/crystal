import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';

/**
 * The toolbar row: the primary "+ Token", right-aligned. The List | Table
 * segment joins it on the left when the Table view ships (stage 3) — until
 * then a control with one live option would only read as broken.
 */
export function TokensToolbar({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect) => void;
}) {
  return (
    <div className='flex items-center justify-end gap-2'>
      <Button
        variant='primary'
        icon={<Plus aria-hidden='true' size={12} strokeWidth={1.5} />}
        aria-label='Add token'
        onClick={(event) =>
          onCreate(event.currentTarget.getBoundingClientRect())
        }
      >
        Token
      </Button>
    </div>
  );
}
