import type { ReactNode } from 'react';
import { cn } from '../utils/cn';
import {
  noticeActionClassName,
  noticePresentation,
  type NoticeSeverity,
} from './noticePresentation';

/**
 * A notice's weight. It picks the icon, the accent and — for assistive
 * technology — the live-region politeness: an `error` interrupts
 * (`role="alert"`), `info` and `warning` wait their turn (`role="status"`).
 */
export type InlineNoticeSeverity = NoticeSeverity;

export interface InlineNoticeAction {
  label: string;
  onClick(): void;
}

export interface InlineNoticeProps {
  id?: string;
  severity: InlineNoticeSeverity;
  /** Field captions and loading text keep their layout without a card or icon. */
  appearance?: 'surface' | 'plain';
  /** Field descriptions are non-live; severity still owns their visual weight. */
  live?: 'polite' | 'assertive' | 'off';
  children: ReactNode;
  /** One follow-up the reader can take right here — retry, reload, … */
  action?: InlineNoticeAction;
  className?: string;
}

/**
 * An inline, in-flow notice: icon + message + optional action, in the flow
 * of the surface it describes rather than floating over it. A quiet, themed
 * surface keeps copy readable; the icon's accent carries severity. The in-place
 * counterpart of a toast — use it when the message belongs to one surface and
 * must stay visible until its cause goes away.
 */
export function InlineNotice({
  id,
  severity,
  appearance = 'surface',
  live,
  children,
  action,
  className,
}: InlineNoticeProps): React.JSX.Element {
  const {
    icon: Icon,
    accent,
    role: defaultRole,
  } = noticePresentation[severity];
  const role =
    live === 'off'
      ? undefined
      : live === 'polite'
        ? 'status'
        : live === 'assertive'
          ? 'alert'
          : defaultRole;
  return (
    <div
      id={id}
      role={role}
      aria-live={live}
      aria-atomic={live === 'off' ? undefined : true}
      className={cn(
        'flex min-w-0 items-start',
        appearance === 'surface'
          ? 'gap-2.5 rounded-lg border border-[var(--panel-separator)] bg-[var(--panel-input-bg)]/50 px-3 py-2.5 text-label leading-5 text-[var(--foreground)]'
          : cn(
              'text-caption leading-4',
              severity === 'info' ? 'text-[var(--foreground-muted)]' : accent,
            ),
        className,
      )}
    >
      {appearance === 'surface' ? (
        <Icon
          aria-hidden='true'
          size={14}
          className={cn('mt-[3px] shrink-0', accent)}
        />
      ) : null}
      <div className='flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1'>
        <div
          className={cn(
            'min-w-0 [overflow-wrap:anywhere]',
            appearance === 'plain' ? 'flex-1' : 'flex-[1_1_12rem]',
          )}
        >
          {children}
        </div>
        {action ? (
          <button
            type='button'
            onClick={() => action.onClick()}
            className={cn('shrink-0 -my-1', noticeActionClassName)}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
