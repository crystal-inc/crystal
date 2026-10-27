import type { AgentChatItemView, AgentChatTurnView } from './agentChatView';
import { isTerminalPhase } from './agentTimeline';

export type AgentActivityHistoryItem =
  | Readonly<{ kind: 'status'; key: string; label: string }>
  | AgentChatItemView;
export interface AgentActivityView {
  readonly current: Readonly<{ key: string; label: string }> | null;
  readonly history: readonly AgentActivityHistoryItem[];
  readonly messages: readonly AgentChatItemView[];
}

const STATUS_LABELS = { thinking: 'Thinking', writing: 'Writing' } as const;

function indexItems(
  items: readonly AgentChatItemView[],
  result = new Map<string, AgentChatItemView>(),
): Map<string, AgentChatItemView> {
  for (const item of items) {
    result.set(item.key, item);
    if (item.kind === 'tool') indexItems(item.subagents, result);
    if (item.kind === 'child') indexItems(item.items, result);
  }
  return result;
}

function activeItem(
  items: readonly AgentChatItemView[],
): Exclude<
  AgentChatItemView,
  { kind: 'text' | 'user-message' | 'notice' }
> | null {
  for (const item of [...items].reverse()) {
    if (item.kind === 'tool') {
      const child = activeItem(item.subagents);
      if (child) return child;
      if (item.status === 'running') return item;
    }
    if (item.kind === 'child' && !item.done)
      return activeItem(item.items) ?? item;
  }
  return null;
}

function currentActivity(
  turn: AgentChatTurnView,
  items: ReadonlyMap<string, AgentChatItemView>,
): AgentActivityView['current'] {
  if (isTerminalPhase(turn.phase)) return null;
  if (turn.phase === 'queued')
    return {
      key: `activity:${turn.turnId}:queued`,
      label: turn.pending ? 'Starting…' : 'Queued',
    };
  const current = turn.activity?.current;
  if (current?.kind === 'status')
    return { key: current.key, label: `${STATUS_LABELS[current.status]}…` };
  const recorded = current?.kind === 'item' ? items.get(current.key) : null;
  const active =
    recorded && (recorded.kind === 'tool' || recorded.kind === 'child')
      ? recorded
      : activeItem(turn.items);
  if (active) return { key: active.key, label: `${active.label}…` };
  return {
    key: `activity:${turn.turnId}:status`,
    label: turn.items.some((item) => item.kind === 'text' && item.streaming)
      ? 'Writing…'
      : 'Thinking…',
  };
}

/** One live row, with prior generic activities and all expandable cards in event order. */
export function buildAgentActivityView(
  turn: AgentChatTurnView,
): AgentActivityView {
  const items = indexItems(turn.items);
  const current = currentActivity(turn, items);
  const archiveMessages =
    isTerminalPhase(turn.phase) &&
    turn.items.some((item) => item.kind === 'user-message');
  const lastMessage =
    archiveMessages && turn.phase === 'completed'
      ? turn.items.findLast((item) => item.kind === 'text')
      : undefined;
  const messages = turn.items.filter((item) =>
    archiveMessages
      ? item === lastMessage
      : item.kind === 'text' || item.kind === 'user-message',
  );
  const topLevel = new Map(
    turn.items
      .filter((item) =>
        archiveMessages
          ? item !== lastMessage
          : item.kind !== 'text' && item.kind !== 'user-message',
      )
      .map((item) => [item.key, item]),
  );
  const history: AgentActivityHistoryItem[] = [];
  const added = new Set<string>();
  for (const entry of turn.activity?.entries ?? []) {
    if (entry.kind === 'status') {
      if (entry.key !== current?.key)
        history.push({
          kind: 'status',
          key: entry.key,
          label: STATUS_LABELS[entry.status],
        });
    } else {
      const item = topLevel.get(entry.key);
      if (item && !added.has(item.key)) {
        history.push(item);
        added.add(item.key);
      }
    }
  }
  for (const item of topLevel.values())
    if (!added.has(item.key)) history.push(item);
  return { current, history, messages };
}
