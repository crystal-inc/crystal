import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';

type TokensViewMode = 'lista' | 'tabela';

/** List | Table (Table ships in stage 3) and the primary "+ Token". */
export function TokensToolbar({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect) => void;
}) {
  return (
    <div className='flex items-center justify-between gap-2'>
      <div role='group' aria-label='View' className='w-[148px]'>
        <SegmentedControl<TokensViewMode>
          value='lista'
          onChange={() => undefined}
          options={[
            { value: 'lista', content: 'List' },
            {
              value: 'tabela',
              content: 'Table',
              disabled: true,
              title: 'Coming soon',
            },
          ]}
        />
      </div>
      <Button
        variant='primary'
        className='h-7'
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
