import {
  isProjectToolDetail,
  type AgentChatItemView,
  type AgentChatTurnView,
} from './agentChatView';
import { placeAgentComponents } from './agentComponentPlacement';
import { isTerminalPhase } from './agentTimeline';
import {
  buildAgentChatBlocks,
  findAgentChatItem,
  type AgentChatBlock,
} from './agentChatBlocks';

export interface AgentActivityView {
  readonly current: Readonly<{ key: string; label: string }> | null;
  readonly work: readonly AgentChatBlock[];
  readonly liveWorkKey: string | null;
  readonly components: readonly Extract<AgentChatItemView, { kind: 'ui' }>[];
  readonly finalMessage: Extract<AgentChatItemView, { kind: 'text' }> | null;
}

/** Tools whose phase label replaces Thinking, including immediate result interpretation. */
export const THINKING_PRIORITY_TOOLS: readonly string[] = [
  'edit',
  'read',
  'native:claude:Bash',
  'native:claude:Read',
  'native:codex:exec_command',
  'native:codex:write_stdin',
  'native:claude:Edit',
  'native:claude:Write',
  'native:codex:apply_patch',
];

type Tool = Extract<AgentChatItemView, { kind: 'tool' }>;

function isPriorityTool(item: Tool): boolean {
  return (
    THINKING_PRIORITY_TOOLS.includes(item.name) ||
    (item.projectActivity !== undefined && !isProjectToolDetail(item))
  );
}

function activeItem(
  items: readonly AgentChatItemView[],
  priorityOnly = false,
): Exclude<
  AgentChatItemView,
  { kind: 'text' | 'user-message' | 'notice' | 'activity' | 'ui' }
> | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === 'tool') {
      const child = activeItem(item.subagents, priorityOnly);
      if (child) return child;
      if (
        item.status === 'running' &&
        !isProjectToolDetail(item) &&
        (!priorityOnly || isPriorityTool(item))
      )
        return item;
    }
    if (item.kind === 'child' && !item.done) {
      const child = activeItem(item.items, priorityOnly);
      if (child) return child;
      if (!priorityOnly) return item;
    }
  }
  return null;
}

function currentActivity(
  turn: AgentChatTurnView,
): AgentActivityView['current'] {
  if (isTerminalPhase(turn.phase) || turn.phase === 'paused') return null;
  if (turn.phase === 'queued')
    return {
      key: `activity:${turn.turnId}:queued`,
      label: turn.pending ? 'Starting…' : 'Queued',
    };
  const current = turn.activity?.current;
  if (hasRunningActivity(turn.items))
    return turn.items.at(-1)?.kind === 'user-message'
      ? { key: `activity:${turn.turnId}:response`, label: 'Thinking…' }
      : null;
  // Standalone activities and cards seal previous work, including tools still running in parallel.
  const boundary = turn.items.findLastIndex(
    (item) => item.kind === 'activity' || item.kind === 'ui',
  );
  const items = turn.items.slice(boundary < 0 ? 0 : boundary + 1);
  // Writing is still ongoing work, represented by the same Thinking indicator.
  if (current?.kind === 'status' && current.status === 'writing')
    return { key: current.key, label: 'Thinking…' };
  const priority = activeItem(items, true);
  if (priority) return { key: priority.key, label: priority.label };
  const recorded =
    current?.kind === 'item' ? findAgentChatItem(items, current.key) : null;
  const last = items.at(-1);
  if (last?.kind === 'tool' && last.projectActivity === 'check') {
    const previous = items.findLast(
      (item) => item.kind !== 'tool' || item.projectActivity !== 'check',
    );
    if (
      previous?.kind === 'tool' &&
      previous.projectActivity === 'preview' &&
      previous.status === 'completed'
    )
      return { key: previous.key, label: previous.label };
  }
  if (current?.kind === 'status')
    return { key: current.key, label: 'Thinking…' };
  if (
    recorded?.kind === 'tool' &&
    recorded.status === 'completed' &&
    isPriorityTool(recorded)
  )
    return { key: recorded.key, label: recorded.label };
  const active =
    recorded && (recorded.kind === 'tool' || recorded.kind === 'child')
      ? recorded
      : activeItem(items);
  if (active) return { key: active.key, label: 'Thinking…' };
  return { key: `activity:${turn.turnId}:status`, label: 'Thinking…' };
}

function hasRunningActivity(items: readonly AgentChatItemView[]): boolean {
  return items.some((item) => {
    if (item.kind === 'activity') return item.status === 'running';
    if (item.kind === 'child')
      return !item.done && hasRunningActivity(item.items);
    return item.kind === 'tool' && hasRunningActivity(item.subagents);
  });
}

/** One ordered work stream and one final answer, independent of disclosure state. */
export function buildAgentActivityView(
  turn: AgentChatTurnView,
): AgentActivityView {
  const finished = isTerminalPhase(turn.phase);
  const stopped = turn.phase === 'cancelled';
  const items = stopped
    ? turn.items.filter((item) => item.kind !== 'text' || item.text.trim())
    : turn.items;
  const lastMessage = items.findLast(
    (item) => item.kind === 'text' || item.kind === 'user-message',
  );
  const finalMessage =
    (turn.phase === 'completed' || stopped) && lastMessage?.kind === 'text'
      ? lastMessage
      : null;
  const components = finished
    ? placeAgentComponents(items, finalMessage).components
    : [];
  const work = buildAgentChatBlocks(
    finished
      ? items.filter((item) => item !== finalMessage && item.kind !== 'ui')
      : items,
  );
  // User steering preserves an existing group, except across a standalone activity.
  const lastBoundary = work.findLastIndex(
    (block) =>
      block.kind === 'tool' ||
      block.kind === 'activity' ||
      block.kind === 'ui' ||
      (block.kind === 'text' && block.text.trim().length > 0),
  );
  const lastWork = work.findLastIndex(
    (block) =>
      block.kind === 'activity-group' &&
      block.items.some((item) => item.kind === 'tool' || item.kind === 'child'),
  );
  const liveWorkKey =
    !finished &&
    turn.phase !== 'paused' &&
    lastWork > lastBoundary
      ? work[lastWork]!.key
      : null;
  return {
    current: currentActivity(turn),
    work,
    liveWorkKey,
    finalMessage,
    components,
  };
}
