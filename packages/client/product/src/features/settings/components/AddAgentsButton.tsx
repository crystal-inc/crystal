import type { Ref } from 'react';
import { Plus } from '@repo/ui-kit/icons';

export function AddAgentsButton({
  ref,
  label = 'Add agents',
  onClick,
}: {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly label?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type='button'
      ref={ref}
      aria-haspopup='dialog'
      onClick={onClick}
      className='flex h-11 items-center whitespace-nowrap gap-2 text-left text-[13px] font-medium text-[var(--dashboard-text-secondary)] hover:text-[var(--dashboard-text)] focus-visible:outline-none focus-visible:underline'
    >
      <Plus size={14} aria-hidden='true' />
      {label}
    </button>
  );
}
