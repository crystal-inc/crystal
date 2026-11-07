import type { ReactNode } from 'react';
import { AlertCircle, Info } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

export type StatusMessageTone = 'error' | 'warning' | 'info';

const TONE_ICON_CLASS: Record<StatusMessageTone, string> = {
  error: 'text-[var(--danger)]',
  warning: 'text-[var(--warning)]',
  info: 'text-foreground-muted',
};

/**
 * The one way the product says a screen cannot be shown: said once and quietly in the middle, as
 * an empty collection is — a mark, what happened in the primary text, what to do about it in the
 * tertiary, then the actions. `children` holds anything the reader chooses from (a list of copies)
 * between the explanation and the actions.
 */
export function StatusMessage({
  tone = 'error',
  title,
  description,
  detail,
  actions,
  children,
  className,
}: {
  readonly tone?: StatusMessageTone;
  readonly title: string;
  readonly description?: ReactNode;
  /** Secondary information, e.g. what the device reported, below the description. */
  readonly detail?: ReactNode;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <section
      role={tone === 'error' ? 'alert' : 'status'}
      aria-label={title}
      className={cn(
        'flex w-full max-w-[400px] flex-col items-center text-center',
        className,
      )}
    >
      <span
        aria-hidden='true'
        className='mb-4 flex size-10 items-center justify-center rounded-full bg-app-control'
      >
        {tone === 'info' ? (
          <Info size={20} strokeWidth={1.5} className={TONE_ICON_CLASS.info} />
        ) : (
          <AlertCircle
            size={20}
            strokeWidth={1.5}
            className={TONE_ICON_CLASS[tone]}
          />
        )}
      </span>
      <h1 className='text-[15px] font-semibold leading-5 text-foreground'>
        {title}
      </h1>
      {description ? (
        <p className='mt-1.5 text-[13px] leading-5 text-foreground-muted'>
          {description}
        </p>
      ) : null}
      {detail ? (
        <p className='mt-2 text-[12px] leading-4 text-foreground-subtle'>
          {detail}
        </p>
      ) : null}
      {children ? <div className='mt-5 w-full'>{children}</div> : null}
      {actions ? (
        <div className='mt-5 flex flex-wrap items-center justify-center gap-2'>
          {actions}
        </div>
      ) : null}
    </section>
  );
}
