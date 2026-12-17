import { Plus } from '@repo/ui-kit/icons';
import { HEADER_TEXT_BUTTON_CLASS } from './headerButtonStyles';

export function AddTokenButton({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  return (
    <button
      type='button'
      onClick={(event) =>
        onCreate(
          event.currentTarget.getBoundingClientRect(),
          event.currentTarget,
        )
      }
      className={HEADER_TEXT_BUTTON_CLASS}
    >
      <span className='grid size-4 place-items-center'>
        <Plus aria-hidden='true' size={14} strokeWidth={1.5} />
      </span>
      Add token
    </button>
  );
}
