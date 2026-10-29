import type { AgentSessionEventPayload } from '@repo/api-contracts';
import type { AgentTimelineItem, AgentTimelineTurn } from './agentTimeline';
import { agentTimelineItemKey } from './agentTimelineItemKey';

export type AgentActivityEntry =
  | Readonly<{ kind: 'status'; key: string; status: 'thinking' | 'writing' | 'compacting' }>
  | Readonly<{ kind: 'item'; key: string }>;

/** Client-only facts reconstructed from the same durable event log as the cards. */
export interface AgentActivityTrace {
  readonly entries: readonly AgentActivityEntry[];
  readonly current: AgentActivityEntry | null;
  readonly compacting?: readonly string[];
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
  const priorCompacting = trace?.compacting ?? [];
  let compacting = priorCompacting;
  const scope = sessionPath.join('/');
  if (payload.kind === 'context.compaction') {
    if (payload.status === 'running' && !compacting.includes(scope)) compacting = [...compacting, scope];
    if (payload.status === 'completed') compacting = compacting.filter(value => value !== scope);
  }
  if (payload.kind === 'turn.started' || payload.kind === 'turn.completed' ||
    payload.kind === 'turn.failed' || payload.kind === 'turn.cancelled' || payload.kind === 'agent.completed') {
    const endedScope = payload.kind === 'agent.completed'
      ? [...sessionPath, payload.childSessionId].join('/') : scope;
    compacting = compacting.filter(value => endedScope !== '' && value !== endedScope && !value.startsWith(`${endedScope}/`));
  }
  let current = trace?.current ?? null;
  const status = (value: 'thinking' | 'writing' | 'compacting'): AgentActivityEntry =>
    current?.kind === 'status' && current.status === value
      ? current
      : { kind: 'status', key: `activity:${seq}`, status: value };
  const working = (
    retainedPhase?: AgentActivityEntry | null,
  ): AgentActivityEntry => {
    const key =
      activeTool(turn.items)?.key ??
      (retainedPhase?.kind === 'item' ? retainedPhase.key : null) ??
      activeChild(turn.items);
    return key ? { kind: 'item', key } : status('thinking');
  };
  if (turn.phase === 'running' && previous !== turn) {
    switch (payload.kind) {
      case 'context.compaction':
      case 'turn.started':
      case 'tool.started':
      case 'tool.failed':
      case 'agent.spawned':
      case 'agent.completed':
      case 'turn.completed':
      case 'turn.failed':
      case 'turn.cancelled':
      case 'message.retracted':
        current = working();
        break;
      case 'tool.completed': {
        // Result interpretation belongs to the same phase until another action
        // or assistant text advances it. The tool card remains completed.
        const key = `${sessionPath.length ? `${sessionPath.join('/')}/` : ''}tool:${payload.toolCallId}`;
        current = working(
          current?.kind === 'item' && current.key === key ? current : null,
        );
        break;
      }
      case 'message.delta':
        if (
          payload.delta.trim().length > 0 &&
          scopeItems(previous.items, sessionPath) !==
            scopeItems(turn.items, sessionPath)
        )
          current = status('writing');
        break;
      case 'message.completed':
        if (
          (payload.text.trim().length > 0 ||
            (current?.kind === 'status' && current.status === 'writing')) &&
          scopeItems(previous.items, sessionPath) !==
            scopeItems(turn.items, sessionPath)
        )
          current = working();
        break;
    }
  } else if (turn.phase !== 'running') {
    current = null;
  }
  if (turn.phase === 'running' && compacting.length) {
    current = trace?.current?.kind === 'status' && trace.current.status === 'compacting'
      ? trace.current : status('compacting');
  } else if (turn.phase !== 'running') compacting = [];
  let entries = trace?.entries ?? [];
  if (payload.kind === 'message.retracted' && sessionPath.length === 0) {
    const retained = new Set(turn.items.map(agentTimelineItemKey));
    entries = entries.filter(
      (entry) => entry.kind === 'status' || retained.has(entry.key),
    );
  }
  const additions: AgentActivityEntry[] = [];
  // Record each new segment or card once. Deltas and tool updates keep their
  // item identity; retracted messages disappear when these references project.
  const appended = trace ? turn.items.slice(previous.items.length) : turn.items;
  for (const item of appended) {
    const key = agentTimelineItemKey(item);
    additions.push({ kind: 'item', key });
  }
  if (current?.kind === 'status' && current !== trace?.current)
    additions.push(current);
  if (additions.length) entries = [...entries, ...additions];
  if (trace && entries === trace.entries && current === trace.current && compacting === priorCompacting)
    return trace;
  return trace || current || entries.length ? { entries, current, ...(compacting.length ? { compacting } : {}) } : undefined;
}
