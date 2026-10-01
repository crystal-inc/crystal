import { ActivityDot } from '@/shared/components/ActivityDot';
import { Fragment, type Ref, type ReactNode } from 'react';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import { ChevronDown } from '@repo/ui-kit/icons';
import './AiChatTranscript.css';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  AI_NOTICE_ACTION_LABELS,
  conversationTurnSeverity,
} from '@/features/ai-agent/domain/aiNotices';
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
import { AiChatMessageContent } from '@/features/editor/ui/ai/AiChatMessageContent';
import { AiChatCompletion } from './AiChatCompletion';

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
  completed?: boolean;
  notices?: readonly AiConversationNotice[];
  /** The notice that carries the retry affordance, when one makes sense. */
  retryNoticeId?: string;
  onRetryTurn?(): void;
  localMessages?: readonly AiChatMessage[];
  endRef?: Ref<HTMLDivElement>;
  review?: ReactNode;
  reviewBeforeItemId?: string;
  hideAgentActivity?: boolean;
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
  completed = runTiming?.status === 'completed',
  notices = [],
  retryNoticeId,
  onRetryTurn,
  localMessages = [],
  endRef,
  review,
  reviewBeforeItemId,
  hideAgentActivity = false,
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
    <div className={runTiming.status === 'working' ? undefined : '-mb-2'}>
      <AgentRunTimingRow timing={runTiming.timing} status={runTiming.status} />
    </div>
  ) : null;
  const hasActiveProgress =
    Boolean(review) ||
    items.some(
      (item) => item.kind !== 'message' && item.status === 'in-progress',
    );
  const activeMessageId =
    runTiming?.status === 'working' && !hasActiveProgress
      ? items
          .slice(lastUserMessageIndex + 1)
          .findLast(
            (item) => item.kind === 'message' && item.role === 'assistant',
          )?.id
      : undefined;
  const renderItem = (item: AgentTranscriptItem, itemIndex: number) => {
    const appendTiming = itemIndex === lastUserMessageIndex;
    if (item.kind === 'message') {
      const localMessage = localMessagesById.get(item.id);
      const isAssistantAnswer =
        item.role === 'assistant' && item.content.trim().length > 0;
      return (
        <Fragment key={item.id}>
          <div
            data-transcript-item-kind='message'
            data-transcript-item-id={item.id}
            data-message-role={
              item.role === 'user' && item.content ? undefined : item.role
            }
            className={
              item.role === 'user'
                ? 'ml-auto min-w-0 max-w-[86%] text-title leading-6 text-foreground'
                : isAssistantAnswer
                  ? 'relative min-w-0 max-w-full pl-7 text-title leading-6 text-foreground'
                  : 'min-w-0 max-w-full text-title leading-6 text-foreground'
            }
          >
            {isAssistantAnswer ? (
              <span className='absolute left-[5px] top-2.5 flex'>
                <ActivityDot active={item.id === activeMessageId} />
              </span>
            ) : null}
            {localMessage?.attachments?.length ? (
              <div className='mb-3 flex gap-2 overflow-x-auto overflow-y-hidden [justify-content:safe_end]'>
                {localMessage.attachments.map((attachment) => (
                  <AiAttachmentPreview
                    key={attachment.id}
                    attachment={attachment}
                  />
                ))}
              </div>
            ) : null}
            {!hideAgentActivity &&
            localMessage?.activity?.kind === 'agent-progress' ? (
              <AiAgentActivityCard activity={localMessage.activity} />
            ) : null}
            {localMessage?.activity?.kind === 'run-timing' ? (
              <AiFlowTimingRow activity={localMessage.activity} />
            ) : null}
            {item.content ? (
              item.role === 'user' ? (
                <div
                  data-message-role='user'
                  className='ml-auto whitespace-pre-wrap break-words rounded-[12px] bg-[var(--panel-input-bg)] px-4 py-2.5 text-title leading-6 text-foreground'
                >
                  {item.content}
                </div>
              ) : (
                <AiChatMessageContent content={item.content} />
              )
            ) : null}
          </div>
          {appendTiming ? timingRow : null}
          {noticesByMessageId.get(item.id)?.map((notice) => (
            <div
              key={notice.id}
              data-conversation-status={notice.kind}
              className='max-w-full'
            >
              <InlineNotice
                severity={conversationTurnSeverity(notice.kind)}
                action={
                  notice.id === retryNoticeId && onRetryTurn
                    ? {
                        label: AI_NOTICE_ACTION_LABELS['retry-turn'],
                        onClick: onRetryTurn,
                      }
                    : undefined
                }
              >
                {notice.message}
              </InlineNotice>
            </div>
          ))}
          {recoverableMessageIds.includes(item.id) && onReviewPendingMessage ? (
            <button
              type='button'
              className='self-end text-section-label underline'
              onClick={() => onReviewPendingMessage(item.id)}
            >
              Review message
            </button>
          ) : null}
        </Fragment>
      );
    }
    if (item.kind === 'delegation') {
      if (hideAgentActivity) return null;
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
              : delegatedAgentLabel(node?.label, nodeLabel(nodeId), item.label),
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
    return (
      <div
        key={item.id}
        data-transcript-item-kind='activity'
        data-transcript-item-id={item.id}
        data-agent-activity-status={item.status}
        className='flex min-h-6 min-w-0 items-center gap-3 text-title leading-6 text-app-label-muted'
      >
        <span
          aria-hidden='true'
          className='flex size-4 shrink-0 items-center justify-center'
        >
          <ActivityDot
            active={
              item.status === 'in-progress' &&
              runTiming?.status !== 'completed' &&
              runTiming?.status !== 'stopped'
            }
          />
        </span>
        <span className='min-w-0 truncate' title={item.label}>
          {item.label}
        </span>
      </div>
    );
  };
  const rows: {
    id: string;
    user: boolean;
    completion?: boolean;
    content: ReactNode;
  }[] = [];
  let responseCompleted = false;
  const latestAssistantId = items.findLast(
    (item) => item.kind === 'message' && item.role === 'assistant',
  )?.id;
  const appendCompletion = () => {
    const lastRow = rows.at(-1);
    if (responseCompleted && lastRow && !lastRow.user) {
      rows.push({
        id: `${lastRow.id}-completion`,
        user: false,
        completion: true,
        content: <AiChatCompletion />,
      });
    }
    responseCompleted = false;
  };
  let activity: AgentTranscriptItem[] = [];
  const flushActivity = () => {
    if (activity.length === 0) return;
    const finished =
      (runTiming !== undefined && runTiming.status !== 'working') ||
      activity.every(
        (item) => item.kind !== 'message' && item.status !== 'in-progress',
      );
    const content = (
      <div className='ai-chat-timeline-items flex flex-col gap-3'>
        {activity.map((item) => renderItem(item, -1))}
      </div>
    );
    rows.push({
      id: activity[0]!.id,
      user: false,
      content: finished ? (
        <details className='ai-chat-activity-disclosure group min-w-0'>
          <summary className='flex cursor-pointer list-none items-center gap-3 text-title leading-6 text-app-label-muted focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
            <span
              aria-hidden='true'
              className='flex size-4 shrink-0 items-center justify-center'
            >
              <ActivityDot />
            </span>
            Activity
            <ChevronDown
              aria-hidden='true'
              size={12}
              className='transition-transform group-open:rotate-180'
            />
          </summary>
          <div className='mt-3'>{content}</div>
        </details>
      ) : (
        content
      ),
    });
    activity = [];
  };
  const appendReview = () => {
    if (!review) return;
    flushActivity();
    rows.push({ id: 'design-review', user: false, content: review });
  };
  items.forEach((item, index) => {
    if (item.id === reviewBeforeItemId) appendReview();
    if (item.kind !== 'message') {
      if (
        item.kind === 'activity' &&
        item.status !== 'in-progress' &&
        !item.rootProgress
      )
        return;
      if (item.kind !== 'delegation' || !hideAgentActivity) activity.push(item);
      return;
    }
    flushActivity();
    if (item.role === 'user') appendCompletion();
    else if (
      localMessagesById.get(item.id)?.turnCompleted ||
      (completed && item.id === latestAssistantId)
    )
      responseCompleted = true;
    rows.push({
      id: item.id,
      user: item.role === 'user',
      content: renderItem(item, index),
    });
  });
  flushActivity();
  if (!items.some((item) => item.id === reviewBeforeItemId)) appendReview();
  if (completed && rows.at(-1)?.user === false) responseCompleted = true;
  appendCompletion();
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
      // Keep selectable text above the panel's resize target. The work-space
      // slot contains this stacking context so portaled menus stay above it.
      className='relative z-[60] min-h-0 flex-1 select-text selection:bg-foreground/15 selection:text-foreground'
    >
      <div className='flex min-h-full flex-col gap-5 px-5 pb-6 pt-7'>
        {runTiming && lastUserMessageIndex < 0 ? timingRow : null}
        {rows.map((row, index) => (
          <div
            key={row.id}
            data-completion={row.completion ? '' : undefined}
            className={`ai-chat-timeline-row flex min-w-0 flex-col gap-5 ${row.user ? (runTiming && row.id === items[lastUserMessageIndex]?.id ? (runTiming.status === 'working' ? 'mb-1' : '') : 'mb-3') : ''}`}
            data-timeline-connected={
              !row.user &&
              rows[index + 1] !== undefined &&
              !rows[index + 1]?.user
                ? ''
                : undefined
            }
          >
            {row.content}
          </div>
        ))}
        <div ref={endRef} aria-hidden='true' />
      </div>
    </ScrollArea>
  );
}
