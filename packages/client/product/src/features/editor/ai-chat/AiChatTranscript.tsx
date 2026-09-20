import { Fragment, type Ref, type ReactNode } from 'react';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type {
  AiChatMessage,
  AiConversationNotice,
} from '@/features/ai-agent/domain/aiTask';
import type {
  AgentRunProjection,
  AgentRunTiming,
} from '@/features/ai-agent/agentRunState';
import { AiAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentPreview';
import { AgentRunTimingRow } from './AgentRunTimingRow';
import { AiAgentActivityCard } from './AiAgentActivityCard';
import { AiFlowTimingRow } from './AiFlowTimingRow';

const PROGRESS_WHITESPACE = /\s+/g;
const DELEGATED_AGENT_FALLBACK = 'Agent';
const CANVAS_DELEGATION_FALLBACK = 'Canvas work';
const CANVAS_PROGRESS_FALLBACK = 'Working on the canvas';

function normalizeProgressLine(value: string): string {
  return value.replace(PROGRESS_WHITESPACE, ' ').trim();
}

function delegatedAgentLabel(
  projectedLabel: string | undefined,
  resolvedLabel: string,
  delegationLabel: string,
): string {
  for (const candidate of [projectedLabel, resolvedLabel, delegationLabel]) {
    if (candidate === undefined) continue;
    const label = normalizeProgressLine(candidate);
    if (label) return label;
  }
  return DELEGATED_AGENT_FALLBACK;
}

function runningChildProgress(
  node: AgentRunProjection['nodes'][string] | undefined,
): string | undefined {
  if (node === undefined) return undefined;

  let latestAssistantMessage: string | undefined;
  for (let index = node.transcript.length - 1; index >= 0; index -= 1) {
    const item = node.transcript[index];
    if (
      item?.kind === 'activity' &&
      item.status === 'in-progress' &&
      item.rootProgress === true
    ) {
      const label = normalizeProgressLine(item.label);
      if (label) return label;
      continue;
    }
    if (
      latestAssistantMessage === undefined &&
      item?.kind === 'message' &&
      item.role === 'assistant'
    ) {
      const content = normalizeProgressLine(item.content);
      if (content) latestAssistantMessage = content;
    }
  }

  return (
    latestAssistantMessage ??
    (node.workKind === 'canvas' ? CANVAS_PROGRESS_FALLBACK : undefined)
  );
}

export interface AiChatTranscriptProps {
  items: readonly AgentTranscriptItem[];
  recoverableMessageIds?: readonly string[];
  onReviewPendingMessage?(messageId: string): void;
  nodeLabel(nodeId: string): string;
  onOpenNode(nodeId: string): void;
  nodes?: AgentRunProjection['nodes'];
  onStopNode?(nodeId: string): void;
  runTiming?: Readonly<{
    timing: AgentRunTiming;
    status: 'working' | 'completed' | 'stopped';
  }>;
  notices?: readonly AiConversationNotice[];
  localMessages?: readonly AiChatMessage[];
  endRef?: Ref<HTMLDivElement>;
  review?: ReactNode;
}

export function AiChatTranscript({
  items,
  recoverableMessageIds = [],
  onReviewPendingMessage,
  nodeLabel,
  onOpenNode,
  nodes = {},
  onStopNode,
  runTiming,
  notices = [],
  localMessages = [],
  endRef,
  review,
}: AiChatTranscriptProps) {
  const localMessagesById = new Map(
    localMessages.map((message) => [message.id, message]),
  );
  const noticesByMessageId = new Map<string, AiConversationNotice[]>();
  for (const notice of notices) {
    const afterMessage = noticesByMessageId.get(notice.afterMessageId) ?? [];
    afterMessage.push(notice);
    noticesByMessageId.set(notice.afterMessageId, afterMessage);
  }
  let lastUserMessageIndex = -1;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === 'message' && item.role === 'user') {
      lastUserMessageIndex = index;
      break;
    }
  }
  const timingRow = runTiming ? (
    <AgentRunTimingRow timing={runTiming.timing} status={runTiming.status} />
  ) : null;
  return (
    <ScrollArea
      role='log'
      aria-label='Conversation'
      aria-live='polite'
      // `select-text` opts this region back out of the app-wide selection block
      // in `styles/index.css`. That block exists because the editor is pointed
      // at rather than read — but a conversation IS read, and an answer the user
      // cannot copy out is worth less than the stray drag-selection the rule
      // prevents. The transcript is the whole of the exception: the composer is
      // already a text field, and everything outside this panel stays locked.
      className='relative z-[60] min-h-0 flex-1 select-text'
    >
      {/* The timer belongs to the answer below: 20px before it, 4px after. */}
      <div className='flex min-h-full flex-col px-5 py-5 [&>*+*]:mt-3 [&>*+[role=timer]]:mt-5 [&>[role=timer]+*]:mt-1'>
        {runTiming && lastUserMessageIndex < 0 ? timingRow : null}
        {items.map((item, itemIndex) => {
          const appendTiming = itemIndex === lastUserMessageIndex;
          if (item.kind === 'message') {
            const localMessage = localMessagesById.get(item.id);
            return (
              <Fragment key={item.id}>
                <div
                  data-transcript-item-kind='message'
                  data-transcript-item-id={item.id}
                  data-message-role={item.role}
                  className={
                    item.role === 'user'
                      ? 'ml-auto max-w-[82%] whitespace-pre-wrap rounded-2xl bg-[var(--panel-input-bg)] px-3.5 py-2.5 text-title leading-6 text-foreground'
                      : 'max-w-full whitespace-pre-wrap break-words text-title leading-6 text-foreground'
                  }
                >
                  {localMessage?.attachments?.length ? (
                    <div className='mb-2 flex gap-2 overflow-x-auto overflow-y-hidden'>
                      {localMessage.attachments.map((attachment) => (
                        <AiAttachmentPreview
                          key={attachment.id}
                          attachment={attachment}
                        />
                      ))}
                    </div>
                  ) : null}
                  {localMessage?.activity?.kind === 'agent-progress' ? (
                    <AiAgentActivityCard activity={localMessage.activity} />
                  ) : null}
                  {localMessage?.activity?.kind === 'run-timing' ? (
                    <AiFlowTimingRow activity={localMessage.activity} />
                  ) : null}
                  {item.content}
                </div>
                {noticesByMessageId.get(item.id)?.map((notice) => (
                  <p
                    key={notice.id}
                    role={notice.kind === 'pending' ? 'status' : 'alert'}
                    data-conversation-status={notice.kind}
                    className='max-w-full whitespace-pre-wrap text-label leading-5 text-app-label-muted'
                  >
                    {notice.message}
                  </p>
                ))}
                {recoverableMessageIds.includes(item.id) &&
                onReviewPendingMessage ? (
                  <button
                    type='button'
                    className='self-end text-section-label underline'
                    onClick={() => onReviewPendingMessage(item.id)}
                  >
                    Review message
                  </button>
                ) : null}
                {appendTiming ? timingRow : null}
              </Fragment>
            );
          }
          if (item.kind === 'delegation') {
            const agents = item.childNodeIds.map((nodeId) => {
              const node = nodes[nodeId];
              const status =
                node?.status === 'completed' || node?.status === 'closed'
                  ? ('done' as const)
                  : node?.status === 'failed' ||
                      node?.status === 'interrupted' ||
                      (node === undefined && item.status === 'failed')
                    ? ('stopped' as const)
                    : node === undefined && item.status === 'completed'
                      ? ('done' as const)
                      : ('working' as const);
              const detail =
                status === 'working' ? runningChildProgress(node) : undefined;
              return {
                id: nodeId,
                label:
                  node?.workKind === 'canvas'
                    ? CANVAS_DELEGATION_FALLBACK
                    : delegatedAgentLabel(
                        node?.label,
                        nodeLabel(nodeId),
                        item.label,
                      ),
                status,
                ...(detail ? { detail } : {}),
              };
            });
            return (
              <div
                key={item.id}
                data-transcript-item-kind='delegation'
                data-transcript-item-id={item.id}
                className='min-w-0 text-title leading-6 text-foreground'
              >
                <AiAgentActivityCard
                  activity={{ kind: 'agent-progress', agents }}
                  onOpenAgent={onOpenNode}
                  onStopAgent={onStopNode}
                  canStopAgent={(nodeId) =>
                    nodes[nodeId]?.capabilities.targetedStop === true
                  }
                />
              </div>
            );
          }
          if (item.status !== 'in-progress') return null;
          return (
            <div
              key={item.id}
              data-transcript-item-kind='activity'
              data-transcript-item-id={item.id}
              data-agent-activity-status={item.status}
              className='flex min-h-6 min-w-0 items-center gap-2 text-title leading-6 text-app-label-muted'
            >
              <span
                aria-hidden='true'
                className='block size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-r-transparent motion-reduce:animate-none'
              />
              <span className='min-w-0 truncate' title={item.label}>
                {item.label}
              </span>
            </div>
          );
        })}
        {review}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
