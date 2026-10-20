import type { AgentCanvasTarget, AgentSessionEvent } from '@repo/api-contracts';

export const AGENT_CANVAS_SETTLE_MS = 1_400;
// A lost/offline workspace head must not retain session owners forever. A 30 s
// wait allows ordinary collaboration catch-up; after it we close without claiming a commit.
export const AGENT_CANVAS_COMMIT_WAIT_MS = 30_000;
export const AGENT_CANVAS_MAX_TARGETS = 24;
const MAX_OPERATIONS = 16;

export interface AgentCanvasActivityItem extends Omit<
  AgentCanvasTarget,
  'nodeIds'
> {
  readonly id: string;
  readonly toolKey: string;
  readonly sessionPath: readonly string[];
  readonly nodeIds: readonly string[];
  readonly phase: 'working' | 'awaiting-commit' | 'settled' | 'error';
  readonly commitWaitUntilMs?: number;
  readonly expiresAtMs: number | null;
  readonly serverSequence?: number;
}

export interface AgentCanvasActivityState {
  readonly lastSeq: number;
  readonly ready: boolean;
  readonly items: readonly AgentCanvasActivityItem[];
}

export const EMPTY_AGENT_CANVAS_ACTIVITY: AgentCanvasActivityState = {
  lastSeq: 0,
  ready: false,
  items: [],
};

const toolKey = (event: AgentSessionEvent, toolCallId: string): string =>
  JSON.stringify([event.turnId, event.sessionPath, toolCallId]);
const startsWithPath = (
  path: readonly string[],
  prefix: readonly string[],
): boolean => prefix.every((id, index) => path[index] === id);
const boundedIds = (ids: readonly string[]): readonly string[] =>
  [...new Set(ids)].slice(0, AGENT_CANVAS_MAX_TARGETS);

/** Transient facts from accepted tool events, never from chat text or speculative edits. */
export function projectAgentCanvasEvent(
  previous: AgentCanvasActivityState,
  event: AgentSessionEvent,
  context: { nowMs: number; pageId: string },
): AgentCanvasActivityState {
  if (event.payload.kind === 'stream.ready')
    return { ...previous, ready: true };
  if (event.seq <= previous.lastSeq) return previous;
  const payload = event.payload;
  let items = previous.items;
  switch (payload.kind) {
    case 'tool.canvas-targets': {
      const key = toolKey(event, payload.toolCallId);
      const additions: AgentCanvasActivityItem[] = payload.targets
        .filter((target) => target.pageId === context.pageId)
        .slice(0, MAX_OPERATIONS)
        .map((target, index) => {
          const nodeIds = boundedIds(target.nodeIds);
          return {
            ...target,
            nodeIds,
            ...(target.removedGeometry
              ? {
                  removedGeometry: target.removedGeometry.filter((region) =>
                    nodeIds.includes(region.nodeId),
                  ),
                }
              : {}),
            id: `${key}:${index}`,
            toolKey: key,
            sessionPath: event.sessionPath,
            phase: 'working',
            expiresAtMs: null,
          };
        });
      items = [
        ...items.filter((item) => item.toolKey !== key),
        ...additions,
      ].slice(-MAX_OPERATIONS);
      break;
    }
    case 'tool.completed':
    case 'tool.canvas-committed':
    case 'tool.failed': {
      const key = toolKey(event, payload.toolCallId);
      const expiresAtMs = context.nowMs + AGENT_CANVAS_SETTLE_MS;
      items = items.flatMap((item) => {
        if (item.toolKey !== key) return [item];
        if (item.phase !== 'working') return [item];
        if (!previous.ready) return [];
        const createdIds =
          payload.kind !== 'tool.failed'
            ? (payload.createdIds ?? payload.createdRootIds ?? [])
            : [];
        return [
          {
            ...item,
            nodeIds:
              item.operation === 'create' && item.nodeIds.length === 0
                ? boundedIds(createdIds)
                : item.nodeIds,
            phase: payload.kind === 'tool.failed' ? ('error' as const)
              : payload.serverSequence === undefined ? ('settled' as const) : ('awaiting-commit' as const),
            expiresAtMs: payload.kind !== 'tool.failed' && payload.serverSequence !== undefined ? null : expiresAtMs,
            ...(payload.kind !== 'tool.failed' && payload.serverSequence !== undefined
              ? { commitWaitUntilMs: context.nowMs + AGENT_CANVAS_COMMIT_WAIT_MS } : {}),
            ...(payload.kind !== 'tool.failed' &&
            payload.serverSequence !== undefined
              ? { serverSequence: payload.serverSequence }
              : {}),
          },
        ];
      });
      break;
    }
    case 'turn.completed':
    case 'turn.failed':
    case 'turn.cancelled':
      items = items.filter(
        (item) =>
          item.phase !== 'working' ||
          !startsWithPath(item.sessionPath, event.sessionPath),
      );
      break;
    case 'agent.completed': {
      const path = [...event.sessionPath, payload.childSessionId];
      items = items.filter(
        (item) =>
          item.phase !== 'working' || !startsWithPath(item.sessionPath, path),
      );
      break;
    }
  }
  return { ...previous, lastSeq: event.seq, items };
}

/** Deadlines belong to this ephemeral owner, not a renderer animation loop. */
export function expireAgentCanvasActivity(
  state: AgentCanvasActivityState,
  nowMs: number,
): AgentCanvasActivityState {
  const items = state.items.filter(
    (item) => (item.expiresAtMs ?? item.commitWaitUntilMs ?? Infinity) > nowMs,
  );
  return items.length === state.items.length ? state : { ...state, items };
}


/** The full pulse starts at applied collaboration state, never at agent-event arrival. */
export function commitAgentCanvasActivity(
  state: AgentCanvasActivityState,
  serverSequence: number | null,
  nowMs: number,
): AgentCanvasActivityState {
  if (!state.ready || serverSequence === null) return state;
  let changed = false;
  const items = state.items.map((item) => {
    if (item.phase !== 'awaiting-commit' || item.serverSequence === undefined || serverSequence < item.serverSequence) return item;
    changed = true;
    const { commitWaitUntilMs: _wait, ...committed } = item;
    return { ...committed, phase: 'settled' as const, expiresAtMs: nowMs + AGENT_CANVAS_SETTLE_MS };
  });
  return changed ? { ...state, items } : state;
}

/** A removing outline remains working until collaboration applies its deletion. */
export function visibleAgentCanvasActivity(state: AgentCanvasActivityState): readonly AgentCanvasActivityItem[] {
  return state.items.filter((item) => item.phase !== 'awaiting-commit' || item.operation === 'remove');
}
