import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, Info } from '../icons';
import { cn } from '../utils/cn';

/**
 * A notice's weight. It picks the icon, the accent and — for assistive
 * technology — the live-region politeness: an `error` interrupts
 * (`role="alert"`), `info` and `warning` wait their turn (`role="status"`).
 */
export type InlineNoticeSeverity = 'info' | 'warning' | 'error';

export interface InlineNoticeAction {
  label: string;
  onClick(): void;
}

export interface InlineNoticeProps {
  severity: InlineNoticeSeverity;
  children: ReactNode;
  /** One follow-up the reader can take right here — retry, reload, … */
  action?: InlineNoticeAction;
  className?: string;
}

const ICONS = {
  info: Info,
  warning: AlertTriangle,
  error: AlertCircle,
} as const;

/** Accent per severity. Theme tokens only; the host app defines the values. */
const ACCENTS: Record<InlineNoticeSeverity, string> = {
  info: 'text-[var(--foreground-subtle)]',
  warning: 'text-[var(--warning)]',
  error: 'text-[var(--danger)]',
};

/**
 * An inline, in-flow notice: icon + message + optional action, in the flow
 * of the surface it describes rather than floating over it. Transparent — it
 * takes the surface it sits on; the icon's accent carries the severity. The in-place
 * counterpart of a toast — use it when the message belongs to one surface and
 * must stay visible until its cause goes away.
 */
export function InlineNotice({
  severity,
  children,
  action,
  className,
}: InlineNoticeProps): React.JSX.Element {
  const Icon = ICONS[severity];
  return (
    <div
      role={severity === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 px-2 text-label leading-5 text-[var(--foreground)]',
        className,
      )}
    >
      <Icon
        aria-hidden='true'
        size={14}
        className={cn('mt-[3px] shrink-0', ACCENTS[severity])}
      />
      <span className='min-w-0 flex-1 break-words'>{children}</span>
      {action ? (
        <button
          type='button'
          onClick={() => action.onClick()}
          className='shrink-0 cursor-pointer font-medium text-[var(--foreground)] underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)]'
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
