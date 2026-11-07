import { X } from '@repo/ui-kit/icons';

interface FormDialogHeaderProps {
  title: string;
  closeDisabled: boolean;
  onClose?(): void;
}

export function FormDialogHeader({
  title,
  closeDisabled,
  onClose,
}: FormDialogHeaderProps) {
  return (
    <div className='flex items-center justify-between border-b border-[var(--panel-separator)] px-5 py-4'>
      <h2 className='text-title font-semibold text-foreground'>{title}</h2>
      {onClose && (
        <button
          type='button'
          onClick={onClose}
          disabled={closeDisabled}
          aria-label='Close'
          className='rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-40'
        >
          <X aria-hidden='true' size={15} />
        </button>
      )}
    </div>
  );
}
