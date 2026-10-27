import type { AgentSessionEventPayload } from '@repo/api-contracts';
import type { AgentTimelineItem, AgentTimelineTurn } from './agentTimeline';

export type AgentActivityEntry =
  | Readonly<{ kind: 'status'; key: string; status: 'thinking' | 'writing' }>
  | Readonly<{ kind: 'item'; key: string }>;

/** Client-only facts reconstructed from the same durable event log as the cards. */
export interface AgentActivityTrace {
  readonly entries: readonly AgentActivityEntry[];
  readonly current: AgentActivityEntry | null;
}

function activeTool(
  items: readonly AgentTimelineItem[],
  prefix = '',
): Readonly<{ key: string; seq: number }> | null {
  let latest: Readonly<{ key: string; seq: number }> | null = null;
  for (const item of items) {
    const candidate =
      item.kind === 'tool' && item.status === 'running'
        ? {
            key: `${prefix}tool:${item.toolCallId}`,
            seq: item.activitySeq ?? 0,
          }
        : item.kind === 'child' && !item.done
          ? activeTool(item.items, `${prefix}${item.childSessionId}/`)
          : null;
    if (candidate && (!latest || candidate.seq >= latest.seq))
      latest = candidate;
  }
  return latest;
}

function activeChild(
  items: readonly AgentTimelineItem[],
  prefix = '',
): string | null {
  for (const item of [...items].reverse()) {
    if (item.kind !== 'child' || item.done) continue;
    return (
      activeChild(item.items, `${prefix}${item.childSessionId}/`) ??
      `${prefix}child:${item.childSessionId}`
    );
  }
  return null;
}

function itemKey(
  item: Exclude<AgentTimelineItem, { kind: 'text' | 'user-message' }>,
): string {
  if (item.kind === 'tool') return `tool:${item.toolCallId}`;
  if (item.kind === 'child') return `child:${item.childSessionId}`;
  return `notice:${item.seq}`;
}

function scopeItems(
  items: readonly AgentTimelineItem[],
  path: readonly string[],
): readonly AgentTimelineItem[] | undefined {
  for (const childSessionId of path) {
    const child = items.find(
      (item) => item.kind === 'child' && item.childSessionId === childSessionId,
    );
    if (!child || child.kind !== 'child') return undefined;
    items = child.items;
  }
  return items;
}

/** Records transitions, rather than synthesizing lost Thinking/Writing rows from a final snapshot. */
export function projectAgentActivity(
  previous: AgentTimelineTurn,
  turn: AgentTimelineTurn,
  payload: AgentSessionEventPayload,
  seq: number,
  sessionPath: readonly string[],
): AgentActivityTrace | undefined {
  const trace = previous.activity;
  let current = trace?.current ?? null;
  const status = (value: 'thinking' | 'writing'): AgentActivityEntry =>
    current?.kind === 'status' && current.status === value
      ? current
      : { kind: 'status', key: `activity:${seq}`, status: value };
  const working = (): AgentActivityEntry => {
    const key = activeTool(turn.items)?.key ?? activeChild(turn.items);
    return key ? { kind: 'item', key } : status('thinking');
  };
  if (turn.phase === 'running' && previous !== turn) {
    switch (payload.kind) {
      case 'turn.started':
      case 'tool.started':
      case 'tool.completed':
      case 'tool.failed':
      case 'agent.spawned':
      case 'agent.completed':
      case 'turn.completed':
      case 'turn.failed':
      case 'turn.cancelled':
      case 'message.retracted':
        current = working();
        break;
      case 'message.delta':
        if (
          scopeItems(previous.items, sessionPath) !==
          scopeItems(turn.items, sessionPath)
        )
          current = status('writing');
        break;
      case 'message.completed':
        if (
          scopeItems(previous.items, sessionPath) !==
          scopeItems(turn.items, sessionPath)
        )
          current = working();
        break;
    }
  } else if (turn.phase !== 'running') {
    current = null;
  }
  let entries = trace?.entries ?? [];
  const additions: AgentActivityEntry[] = [];
  // The timeline appends non-text items; updates retain their index and only
  // message retraction removes items. Existing activity entries therefore need
  // no rescan when a text delta or a tool result changes an existing item.
  const appended = trace ? turn.items.slice(previous.items.length) : turn.items;
  for (const item of appended) {
    if (item.kind === 'text' || item.kind === 'user-message') continue;
    const key = itemKey(item);
    additions.push({ kind: 'item', key });
  }
  if (current?.kind === 'status' && current !== trace?.current)
    additions.push(current);
  if (additions.length) entries = [...entries, ...additions];
  if (trace && entries === trace.entries && current === trace.current)
    return trace;
  return trace || current || entries.length ? { entries, current } : undefined;
}
