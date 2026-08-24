import type { Ref } from 'react';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';

export interface AiChatTranscriptProps {
  items: readonly AgentTranscriptItem[];
  nodeLabel(nodeId: string): string;
  onOpenNode(nodeId: string): void;
  endRef?: Ref<HTMLDivElement>;
}

export function AiChatTranscript({
  items,
  nodeLabel,
  onOpenNode,
  endRef,
}: AiChatTranscriptProps) {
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
              <div
                key={item.id}
                data-transcript-item-kind='message'
                data-message-role={item.role}
                className={
                  item.role === 'user'
                    ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-app-control-hover px-3 py-2.5 text-title leading-relaxed text-foreground'
                    : 'max-w-full whitespace-pre-wrap text-title leading-relaxed text-foreground'
                }
              >
                {item.content}
              </div>
            );
          }
          if (item.kind === 'delegation') {
            return (
              <div
                key={item.id}
                data-transcript-item-kind='delegation'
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
