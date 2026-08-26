import type { Ref } from 'react';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type { AiChatMessage } from '@/features/ai-agent/domain/aiTask';
import { AiAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentPreview';
import { AiAgentActivityCard } from './AiAgentActivityCard';

export interface AiChatTranscriptProps {
  messages: ReadonlyArray<AiChatMessage>;
  endRef?: Ref<HTMLDivElement>;
}

export function AiChatTranscript({ messages, endRef }: AiChatTranscriptProps) {
  return (
    <ScrollArea
      role='log'
      aria-label='Conversation'
      aria-live='polite'
      className='min-h-0 flex-1'
    >
      <div className='flex min-h-full flex-col gap-5 px-4 py-5'>
        {messages.map((message) => (
          <div
            key={message.id}
            data-message-role={message.role}
            className={
              message.role === 'user'
                ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-[18px] bg-[var(--panel-input-bg)] px-3 py-2.5 text-title leading-relaxed text-foreground'
                : 'max-w-full whitespace-pre-wrap text-title leading-relaxed text-foreground'
            }
          >
            {message.attachments.length > 0 ? (
              <div className='mb-2 flex gap-2 overflow-x-auto overflow-y-hidden'>
                {message.attachments.map((attachment) => (
                  <AiAttachmentPreview
                    key={attachment.id}
                    attachment={attachment}
                  />
                ))}
              </div>
            ) : null}
            {message.activity?.kind === 'agent-progress' ? (
              <AiAgentActivityCard activity={message.activity} />
            ) : null}
            {message.content || null}
          </div>
        ))}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
