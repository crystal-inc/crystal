import type { AgentTranscriptItem } from '@repo/api-contracts';
import type {
  AiChatMessage,
  AiConversationNotice,
} from '@/features/ai-agent/domain/aiTask';
import type { AgentRunProjection } from '@/features/ai-agent/agentRunState';

type Message = Extract<AgentTranscriptItem, { kind: 'message' }>;
const asItem = (message: AiChatMessage): Message => ({
  kind: 'message',
  id: message.id,
  role: message.role,
  content: message.content,
});

/** Keep turn notices below the visible reply while its durable copy catches up. */
export function anchorConversationNotices(
  notices: readonly AiConversationNotice[],
  items: readonly AgentTranscriptItem[],
  messages: readonly AiChatMessage[],
  turnByItem: Readonly<Record<string, string>>,
): readonly AiConversationNotice[] {
  const messageTurns = new Map(
    messages.map((message) => [message.id, message.turnId]),
  );
  const lastMessageByTurn = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== 'message') continue;
    const turnId = messageTurns.get(item.id) ?? turnByItem[item.id];
    if (turnId !== undefined) lastMessageByTurn.set(turnId, item.id);
  }
  return notices.map((notice) => {
    const turnId = messageTurns.get(notice.afterMessageId);
    const afterMessageId =
      turnId === undefined ? undefined : lastMessageByTurn.get(turnId);
    return afterMessageId ? { ...notice, afterMessageId } : notice;
  });
}

/** Durable messages own the text; native events retain their place between it. */
export function mergeChatTranscript(
  messages: readonly AiChatMessage[],
  streamed: readonly AgentTranscriptItem[],
  turnByItem: Readonly<Record<string, string>>,
): readonly AgentTranscriptItem[] {
  const turns = new Map<string, AiChatMessage[]>();
  for (const message of messages) {
    const turn = turns.get(message.turnId) ?? [];
    turn.push(message);
    turns.set(message.turnId, turn);
  }
  const result: AgentTranscriptItem[] = [];
  for (const [turnId, durable] of turns) {
    const events = streamed.filter((item) => turnByItem[item.id] === turnId);
    let cursor = 0;
    const match = (item: AgentTranscriptItem) =>
      item.kind === 'message'
        ? durable.findIndex(
            (message, index) =>
              index >= cursor &&
              message.role === item.role &&
              (message.id === item.id || message.content === item.content),
          )
        : -1;
    const flush = (end: number) => {
      while (cursor <= end) result.push(asItem(durable[cursor++]!));
    };
    while (durable[cursor]?.role === 'user') flush(cursor);
    for (const [index, item] of events.entries()) {
      if (item.kind === 'message') {
        const anchor = match(item);
        if (anchor >= 0) flush(anchor);
        else if (!durable.some((message) => message.role === item.role))
          result.push(item);
        continue;
      }
      // If no native message anchors remain, older hosts still place work
      // after commentary and before the durable final answer.
      const hasLaterAnchor = events
        .slice(index + 1)
        .some((event) => match(event) >= 0);
      if (!hasLaterAnchor) {
        const final = durable.findIndex(
          (message) =>
            message.role === 'assistant' && message.phase === 'final',
        );
        const lastAssistant = durable.findLastIndex(
          (message) => message.role === 'assistant',
        );
        flush(
          (final >= 0
            ? final
            : lastAssistant >= 0
              ? lastAssistant
              : durable.length) - 1,
        );
      } else {
        while (durable[cursor]?.role === 'user') flush(cursor);
      }
      result.push(item);
    }
    flush(durable.length - 1);
  }
  // Unknown turns have no durable counterpart yet. Keep their native order.
  result.push(
    ...streamed.filter((item) => !turns.has(turnByItem[item.id] ?? '')),
  );
  return result;
}

/** Locate the design's own turn, including after a reload or a later user turn. */
export function designReviewAnchor(
  items: readonly AgentTranscriptItem[],
  messages: readonly AiChatMessage[],
  root: AgentRunProjection['nodes'][string] | undefined,
  startedAt?: number,
): string | undefined {
  const userMessages = messages.filter((message) => message.role === 'user');
  const datedUser =
    startedAt === undefined
      ? undefined
      : userMessages.findLast(
          (message) =>
            message.createdAt !== undefined && message.createdAt <= startedAt,
        );
  const nativeTurnId = root?.transcript
    .map((item) => root.transcriptTurnIdByItemId[item.id])
    .filter(Boolean)
    .at(-1);
  const turnId =
    datedUser?.turnId ?? nativeTurnId ?? userMessages.at(-1)?.turnId;
  const delegation = root?.transcript.find(
    (item) =>
      item.kind === 'delegation' &&
      (root.transcriptTurnIdByItemId[item.id] === undefined ||
        root.transcriptTurnIdByItemId[item.id] === turnId),
  );
  if (delegation && items.some((item) => item.id === delegation.id))
    return delegation.id;
  const turnMessages = messages.filter((message) => message.turnId === turnId);
  const final = turnMessages.find(
    (message) => message.role === 'assistant' && message.phase === 'final',
  );
  if (final) return final.id;
  const user = turnMessages.find((message) => message.role === 'user');
  const start = Math.max(
    0,
    items.findIndex((item) => item.id === user?.id),
  );
  const nextUser = items.findIndex(
    (item, index) =>
      index > start && item.kind === 'message' && item.role === 'user',
  );
  const end = nextUser >= 0 ? nextUser : items.length;
  const turnItems = items.slice(start, end);
  const assistants = turnItems.filter(
    (item) => item.kind === 'message' && item.role === 'assistant',
  );
  // Live commentary may not be durable yet. Place progress after it, rather
  // than immediately after the persisted user message.
  const firstAssistantIndex = turnItems.findIndex(
    (item) => item.id === assistants[0]?.id,
  );
  const activity = turnItems.find(
    (item, index) => index > firstAssistantIndex && item.kind !== 'message',
  );
  if (activity) return activity.id;
  if (assistants.length > 1) return assistants.at(-1)?.id;
  return items[end]?.id;
}
