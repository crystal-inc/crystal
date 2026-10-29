import { AGENT_IMAGE_TOOLS } from '@/features/ai-agent/domain/aiNotices';
import type { AgentChatItemView } from './agentChatView';

type Message = Extract<AgentChatItemView, { kind: 'text' | 'user-message' }>;
type StandaloneItem = Extract<AgentChatItemView, { kind: 'activity' }>;
type ActivityItem = Exclude<AgentChatItemView, Message | StandaloneItem>;
type Tool = Extract<AgentChatItemView, { kind: 'tool' }>;

/** Tools that keep their own visible row instead of joining a work group. */
export const STANDALONE_AGENT_TOOLS: readonly string[] = [...AGENT_IMAGE_TOOLS];
export type AgentChatActivityBlock = Readonly<{
  kind: 'activity-group';
  key: string;
  items: readonly ActivityItem[];
}>;
export type AgentChatBlock =
  | Message
  | Tool
  | StandaloneItem
  | AgentChatActivityBlock;

/** Adding a standalone item kind makes it a chronology boundary everywhere. */
export const STANDALONE_AGENT_ITEM_KINDS: readonly AgentChatItemView['kind'][] =
  ['text', 'user-message', 'activity'];

export function isStandaloneAgentChatItem(
  item: AgentChatItemView,
): item is Message | Tool | StandaloneItem {
  return (
    STANDALONE_AGENT_ITEM_KINDS.includes(item.kind) ||
    (item.kind === 'tool' && STANDALONE_AGENT_TOOLS.includes(item.name))
  );
}

/** Messages and standalone tools delimit consecutive work; updates retain its key. */
export function buildAgentChatBlocks(
  items: readonly AgentChatItemView[],
): readonly AgentChatBlock[] {
  const blocks: AgentChatBlock[] = [];
  let group:
    | { kind: 'activity-group'; key: string; items: ActivityItem[] }
    | undefined;
  for (const item of items) {
    if (isStandaloneAgentChatItem(item)) {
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
