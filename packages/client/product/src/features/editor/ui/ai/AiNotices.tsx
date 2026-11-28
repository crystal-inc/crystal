import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Plus } from '@repo/ui-kit/icons';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import {
  AI_NOTICE_ACTION_LABELS,
  type AiNotice,
  type AiNoticeAction,
} from '@/features/ai-agent/domain/aiNotices';

export type AiNoticeHandlers = Readonly<
  Partial<Record<AiNoticeAction, () => void>>
>;

const CATALOG_ERROR_ID = 'catalog:error';

/**
 * The ids of the notices a surface shows in place, for its composer's `aria-describedby`; a
 * notice said in the app's corner instead (the catalog failing) describes nothing there.
 */
export function aiNoticesDescriptionId(
  scope: string,
  notices: readonly AiNotice[],
): string | undefined {
  const ids = notices
    .filter((notice) => notice.id !== CATALOG_ERROR_ID)
    .map((notice) => aiNoticeDomId(scope, notice.id));
  return ids.length > 0 ? ids.join(' ') : undefined;
}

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
  // A catalog that failed to load is said once, in the app's corner, not on every surface.
  const catalogError = notices.find((notice) => notice.id === CATALOG_ERROR_ID);
  const inline = notices.filter((notice) => notice.id !== CATALOG_ERROR_ID);
  const toast = catalogError ? (
    <ModelCatalogErrorToast onReload={handlers['reload-models']} />
  ) : null;
  if (inline.length === 0) return toast;
  return (
    <div className={`flex flex-col gap-2 ${className ?? ''}`}>
      {toast}
      {inline.map((notice) => {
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
