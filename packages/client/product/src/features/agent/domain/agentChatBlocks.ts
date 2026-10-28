import type { AgentChatItemView } from './agentChatView';

type Message = Extract<AgentChatItemView, { kind: 'text' | 'user-message' }>;
type ActivityItem = Exclude<AgentChatItemView, Message>;
export type AgentChatActivityBlock = Readonly<{
  kind: 'activity-group';
  key: string;
  items: readonly ActivityItem[];
}>;
export type AgentChatBlock = Message | AgentChatActivityBlock;

/** Consecutive work belongs to the gap between messages; updates retain its key. */
export function buildAgentChatBlocks(
  items: readonly AgentChatItemView[],
): readonly AgentChatBlock[] {
  const blocks: AgentChatBlock[] = [];
  let group:
    | { kind: 'activity-group'; key: string; items: ActivityItem[] }
    | undefined;
  for (const item of items) {
    if (item.kind === 'text' || item.kind === 'user-message') {
      blocks.push(item);
      group = undefined;
    } else {
      if (!group) {
        group = { kind: 'activity-group', key: `work:${item.key}`, items: [] };
        blocks.push(group);
      }
      group.items.push(item);
    }
  }
  return blocks;
}

/** The same lookup serves current activity and nested work-group membership. */
export function findAgentChatItem(
  items: readonly AgentChatItemView[],
  key: string,
): AgentChatItemView | undefined {
  for (const item of items) {
    if (item.key === key) return item;
    const children =
      item.kind === 'tool'
        ? item.subagents
        : item.kind === 'child'
          ? item.items
          : null;
    const found = children && findAgentChatItem(children, key);
    if (found) return found;
  }
}
