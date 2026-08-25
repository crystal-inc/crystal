import { Fragment, type Ref } from 'react';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type {
  AiChatMessage,
  AiConversationNotice,
} from '@/features/ai-agent/domain/aiTask';

export interface AiChatTranscriptProps {
  messages: ReadonlyArray<AiChatMessage>;
  notices?: ReadonlyArray<AiConversationNotice>;
  endRef?: Ref<HTMLDivElement>;
}

export function AiChatTranscript({
  messages,
  notices = [],
  endRef,
}: AiChatTranscriptProps) {
  const noticesByMessageId = new Map<string, AiConversationNotice[]>();
  for (const notice of notices) {
    const afterMessage = noticesByMessageId.get(notice.afterMessageId) ?? [];
    afterMessage.push(notice);
    noticesByMessageId.set(notice.afterMessageId, afterMessage);
  }

  return (
    <ScrollArea
      role='log'
      aria-label='Conversation'
      aria-live='polite'
      className='min-h-0 flex-1'
    >
      <div className='flex min-h-full flex-col gap-5 px-4 py-5'>
        {messages.map((message) => (
          <Fragment key={message.id}>
            <div
              data-message-role={message.role}
              className={
                message.role === 'user'
                  ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-app-control-hover px-3 py-2.5 text-title leading-relaxed text-foreground'
                  : 'max-w-full whitespace-pre-wrap text-title leading-relaxed text-foreground'
              }
            >
              {message.content}
            </div>
            {noticesByMessageId.get(message.id)?.map((notice) => (
              <p
                key={notice.id}
                role={notice.kind === 'pending' ? 'status' : 'alert'}
                data-conversation-status={notice.kind}
                className='max-w-full whitespace-pre-wrap text-section-label text-foreground-muted'
              >
                {notice.message}
              </p>
            ))}
          </Fragment>
        ))}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
