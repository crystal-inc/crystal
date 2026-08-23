import type { Ref } from 'react';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type { AiChatMessage } from '@/features/editor/templates/primary/WorkSpaceContext';
import { AiAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentPreview';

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
                ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-app-control-hover px-3 py-2.5 text-title leading-relaxed text-foreground'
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
            {message.content}
          </div>
        ))}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
