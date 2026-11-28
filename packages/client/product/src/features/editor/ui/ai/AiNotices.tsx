import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Plus } from '@repo/ui-kit/icons';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import {
  AI_NOTICE_ACTION_LABELS,
  type AiNotice,
  type AiNoticeAction,
} from '@/features/ai-agent/domain/aiNotices';

export type AiNoticeHandlers = Readonly<
  Partial<Record<AiNoticeAction, () => void>>
>;

/** The DOM id a notice renders under, for `aria-describedby` wiring. */
export function aiNoticeDomId(scope: string, noticeId: string): string {
  return `${scope}-${noticeId.replace(/[^a-zA-Z0-9-]/g, '-')}`;
}

/**
 * Lays out the AI surface's notices — structure only. Which notices exist, how
 * severe they are and what they say comes from `aiNotices`; this binds each
 * notice's declared action to a handler, and omits the action when the caller
 * has none to offer.
 */
export function AiNotices({
  scope,
  notices,
  handlers = {},
  className,
}: Readonly<{
  /** Prefix for each notice's DOM id; unique per surface. */
  scope: string;
  notices: readonly AiNotice[];
  handlers?: AiNoticeHandlers;
  className?: string;
}>) {
  if (notices.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 ${className ?? ''}`}>
      {notices.map((notice) => {
        const handler = notice.action ? handlers[notice.action] : undefined;
        const id = aiNoticeDomId(scope, notice.id);
        const text = (
          <>
            <TextWithLinks
              text={notice.message}
              external={notice.severity === 'error'}
            />
            {notice.detail ? (
              <span className='block text-[12px] font-normal leading-4 text-[var(--foreground-muted)]'>
                {notice.detail}
              </span>
            ) : null}
          </>
        );
        // A notice that IS its action (setting something up) is one target, like a quick action.
        if (notice.action === 'set-up-agents' && handler)
          return (
            <InlineNotice
              key={notice.id}
              id={id}
              appearance='tile'
              severity={notice.severity}
              live='off'
              icon={Plus}
              onClick={handler}
            >
              {text}
            </InlineNotice>
          );
        return (
          <InlineNotice
            appearance='tile'
            key={notice.id}
            id={id}
            severity={notice.severity}
            action={
              notice.action && handler
                ? {
                    label: AI_NOTICE_ACTION_LABELS[notice.action],
                    onClick: handler,
                  }
                : undefined
            }
          >
            {text}
          </InlineNotice>
        );
      })}
    </div>
  );
}
