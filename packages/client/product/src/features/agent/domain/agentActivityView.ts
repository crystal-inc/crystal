import type { AgentChatItemView, AgentChatTurnView } from './agentChatView';
import { isTerminalPhase } from './agentTimeline';
import {
  buildAgentChatBlocks,
  findAgentChatItem,
  type AgentChatBlock,
} from './agentChatBlocks';

export interface AgentActivityView {
  readonly current: Readonly<{ key: string; label: string; status?: 'compacting' }> | null;
  readonly work: readonly AgentChatBlock[];
  readonly liveWorkKey: string | null;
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

function activeItem(
  items: readonly AgentChatItemView[],
  toolNames?: readonly string[],
): Exclude<
  AgentChatItemView,
  { kind: 'text' | 'user-message' | 'notice' }
> | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === 'tool') {
      const child = activeItem(item.subagents, toolNames);
      if (child) return child;
      if (
        item.status === 'running' &&
        (!toolNames || toolNames.includes(item.name))
      )
        return item;
    }
    if (item.kind === 'child' && !item.done) {
      const child = activeItem(item.items, toolNames);
      if (child) return child;
      if (!toolNames) return item;
    }
  }
  return null;
}

function currentActivity(
  turn: AgentChatTurnView,
): AgentActivityView['current'] {
  if (isTerminalPhase(turn.phase)) return null;
  if (turn.phase === 'queued')
    return {
      key: `activity:${turn.turnId}:queued`,
      label: turn.pending ? 'Starting…' : 'Queued',
    };
  const current = turn.activity?.current;
  if (current?.kind === 'status' && current.status === 'compacting')
    return { key: current.key, label: 'Compacting conversation…', status: 'compacting' };
  // Writing is still ongoing work, represented by the same Thinking indicator.
  if (current?.kind === 'status' && current.status === 'writing')
    return { key: current.key, label: 'Thinking…' };
  const priority = activeItem(turn.items, THINKING_PRIORITY_TOOLS);
  if (priority) return { key: priority.key, label: priority.label };
  if (current?.kind === 'status')
    return { key: current.key, label: 'Thinking…' };
  const recorded =
    current?.kind === 'item'
      ? findAgentChatItem(turn.items, current.key)
      : null;
  if (
    recorded?.kind === 'tool' &&
    recorded.status === 'completed' &&
    THINKING_PRIORITY_TOOLS.includes(recorded.name)
  )
    return { key: recorded.key, label: recorded.label };
  const active =
    recorded && (recorded.kind === 'tool' || recorded.kind === 'child')
      ? recorded
      : activeItem(turn.items);
  if (active) return { key: active.key, label: 'Thinking…' };
  return { key: `activity:${turn.turnId}:status`, label: 'Thinking…' };
}

/** One ordered work stream and one final answer, independent of disclosure state. */
export function buildAgentActivityView(
  turn: AgentChatTurnView,
): AgentActivityView {
  const finalMessage =
    turn.phase === 'completed'
      ? (turn.items.findLast((item) => item.kind === 'text') ?? null)
      : null;
  const work = buildAgentChatBlocks(
    turn.items.filter((item) => item !== finalMessage),
  );
  // Standalone tools seal prior groups; tool completion and steering do not.
  const lastBoundary = work.findLastIndex(
    (block) =>
      block.kind === 'tool' ||
      (block.kind === 'text' && block.text.trim().length > 0),
  );
  const lastWork = work.findLastIndex(
    (block) =>
      block.kind === 'activity-group' &&
      block.items.some((item) => item.kind === 'tool' || item.kind === 'child'),
  );
  const liveWorkKey =
    !isTerminalPhase(turn.phase) && lastWork > lastBoundary
      ? work[lastWork]!.key
      : null;
  return { current: currentActivity(turn), work, liveWorkKey, finalMessage };
}
