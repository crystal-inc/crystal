import { LoadingSpinner } from './LoadingSpinner';

/** A turning icon where content is on its way; `label` says what, to a screen reader only. */
export function LoadingStatus({ label }: { label: string }) {
  return (
    <div
      role='status'
      aria-label={label}
      className='flex justify-center py-2 text-app-label-muted'
    >
      <LoadingSpinner aria-hidden='true' size={16} strokeWidth={1.5} />
    </div>
  );
}
