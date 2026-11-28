import type { ReactNode } from 'react';
import { cn } from '../utils/cn';
import type { IconComponent } from '../icons';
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
  /**
   * `surface`: a quiet card. `plain`: field captions and loading text keep their layout without
   * a card or icon. `tile`: the quick-action tile's shape, for notices that sit among quick actions.
   */
  appearance?: 'surface' | 'plain' | 'tile';
  /** Field descriptions are non-live; severity still owns their visual weight. */
  live?: 'polite' | 'assertive' | 'off';
  children: ReactNode;
  /** One follow-up the reader can take right here — retry, reload, … */
  action?: InlineNoticeAction;
  /** The whole notice is the action (a `tile` notice only): it renders as one button. */
  onClick?: () => void;
  /** Replaces the severity icon, for a notice that offers something rather than warns. */
  icon?: IconComponent;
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
  onClick,
  icon,
  className,
}: InlineNoticeProps): React.JSX.Element {
  const {
    icon: SeverityIcon,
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
  const Icon = icon ?? SeverityIcon;
  const tile = appearance === 'tile';
  const Root = tile && onClick ? 'button' : 'div';
  return (
    <Root
      id={id}
      role={Root === 'button' ? undefined : role}
      aria-live={Root === 'button' ? undefined : live}
      aria-atomic={Root === 'button' || live === 'off' ? undefined : true}
      {...(Root === 'button'
        ? { type: 'button' as const, onClick }
        : {})}
      className={cn(
        'flex min-w-0',
        tile
          ? // The quick-action tile's shape: a grey, borderless well a step darker than the surface.
            'min-h-12 w-full items-center gap-3 rounded-2xl bg-[var(--notice-tile,var(--panel-input-bg))] px-4 py-3 text-left text-[13px] font-medium leading-5 text-[var(--foreground)]'
          : appearance === 'surface'
            ? 'items-start gap-2.5 rounded-lg border border-[var(--panel-separator)] bg-[var(--panel-input-bg)]/50 px-3 py-2.5 text-label leading-5 text-[var(--foreground)]'
            : cn(
                'items-start text-caption leading-4',
                severity === 'info' ? 'text-[var(--foreground-muted)]' : accent,
              ),
        Root === 'button' &&
          'cursor-pointer transition-colors hover:bg-[var(--notice-tile-hover,var(--panel-separator))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--foreground)]/30',
        className,
      )}
    >
      {tile ? (
        <Icon
          aria-hidden='true'
          size={18}
          strokeWidth={1.5}
          className={cn(
            'shrink-0',
            severity === 'info' ? 'text-[var(--foreground-muted)]' : accent,
          )}
        />
      ) : appearance === 'surface' ? (
        <Icon
          aria-hidden='true'
          size={14}
          className={cn('mt-[3px] shrink-0', accent)}
        />
      ) : null}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1',
          tile ? 'items-center' : 'items-start',
        )}
      >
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
    </Root>
  );
}
