import { Fragment, type Ref } from 'react';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type { AiConversationNotice } from '@/features/ai-agent/domain/aiTask';

export interface AiChatTranscriptProps {
  items: readonly AgentTranscriptItem[];
  nodeLabel(nodeId: string): string;
  onOpenNode(nodeId: string): void;
  notices?: readonly AiConversationNotice[];
  endRef?: Ref<HTMLDivElement>;
}

export function AiChatTranscript({
  items,
  nodeLabel,
  onOpenNode,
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
        {items.map((item) => {
          if (item.kind === 'message') {
            return (
              <Fragment key={item.id}>
                <div
                  data-transcript-item-kind='message'
                  data-transcript-item-id={item.id}
                  data-message-role={item.role}
                  className={
                    item.role === 'user'
                      ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-app-control-hover px-3 py-2.5 text-title leading-relaxed text-foreground'
                      : 'max-w-full whitespace-pre-wrap text-title leading-relaxed text-foreground'
                  }
                >
                  {item.content}
                </div>
                {noticesByMessageId.get(item.id)?.map((notice) => (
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
            );
          }
          if (item.kind === 'delegation') {
            return (
              <div
                key={item.id}
                data-transcript-item-kind='delegation'
                data-transcript-item-id={item.id}
                className='rounded-lg border border-border-subtle px-3 py-2 text-title text-foreground'
              >
                <div>{item.label}</div>
                <div className='text-foreground-secondary'>
                  {item.status === 'in-progress'
                    ? 'In progress'
                    : item.status === 'completed'
                      ? 'Completed'
                      : 'Failed'}
                </div>
                {item.childNodeIds.map((nodeId) => (
                  <button
                    key={nodeId}
                    type='button'
                    className='mt-1 text-foreground-secondary underline'
                    onClick={() => onOpenNode(nodeId)}
                    aria-label={`Open ${nodeLabel(nodeId)}`}
                  >
                    {nodeLabel(nodeId)}
                  </button>
                ))}
              </div>
            );
          }
          return (
            <div
              key={item.id}
              data-transcript-item-kind='activity'
              data-transcript-item-id={item.id}
              className='rounded-lg bg-app-control-hover px-3 py-2 text-title text-foreground-secondary'
            >
              {item.label}
            </div>
          );
        })}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
