import { cn } from '@repo/ui-kit/utils/cn';

export const WARNING_STATUS_TONE =
  'bg-[var(--dashboard-warning-bg)] text-[var(--dashboard-warning)]';
export const SUCCESS_STATUS_TONE =
  'bg-[var(--dashboard-success-bg)] text-[var(--dashboard-success)]';

export function StatusPill({
  label,
  className,
}: {
  readonly label: string;
  readonly className: string;
}) {
  return (
    <span
      role='status'
      className={cn(
        'flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[11px] font-medium leading-4',
        className,
      )}
    >
      <span aria-hidden='true' className='size-1.5 rounded-full bg-current' />
      {label}
    </span>
  );
}
