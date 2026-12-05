import type {
  AgentArtifactEntry,
  CurrentAgentArtifact,
  CurrentChatComponentArtifact,
} from './agentArtifacts';
import type {
  AgentEditorContext,
  AgentPhotoAttribution,
  AgentSessionEvent as PersistedAgentSessionEvent,
  AgentSessionEventPayload as PersistedAgentSessionEventPayload,
  AgentSessionNoticeCode,
  AgentTurnFailureCode,
} from '@repo/api-contracts';
import type { AgentToolCardStatus } from '@/features/ai-agent/domain/aiNotices';
import { projectAgentActivity, type AgentActivityTrace } from './agentActivity';
import type { AgentStandaloneActivity } from './agentStandaloneActivity';

type PublishedArtifactPayload = Extract<
  PersistedAgentSessionEventPayload,
  { kind: 'artifact.available' }
>;
export type AgentTimelineEventPayload =
  | Exclude<PersistedAgentSessionEventPayload, PublishedArtifactPayload>
  | (Omit<PublishedArtifactPayload, 'artifact'> & {
      readonly artifact: CurrentAgentArtifact;
    });
export type AgentTimelineEvent = Omit<PersistedAgentSessionEvent, 'payload'> & {
  readonly payload: AgentTimelineEventPayload;
};

/** A pure projection of the ordered session log. `lastSeq` makes replay after reconnect idempotent. */
export type AgentTurnPhase =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';
export type AgentSubagentStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AgentTextItem {
  readonly kind: 'text';
  readonly artifactSeq?: number;
  readonly step: number;
  /** A continued assistant message gets a new segment after a user message. */
  readonly segmentSeq?: number;
  readonly messageId?: string;
  readonly attempt: number;
  readonly text: string;
  readonly final: boolean;
}
export interface AgentUserMessageItem {
  readonly kind: 'user-message';
  readonly messageId: string;
  readonly text: string;
  readonly presentation?: import('@repo/api-contracts').AgentMessagePresentation;
  readonly attachmentIds: readonly string[];
  readonly fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
  readonly localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
}
export interface AgentToolItem {
  readonly kind: 'tool';
  readonly toolCallId: string;
  readonly name: string;
  readonly subject: string | null;
  readonly count: number;
  readonly status: AgentToolCardStatus;
  readonly activitySeq?: number;
  readonly changedIds: readonly string[];
  readonly lint: Readonly<{ errorCount: number; warningCount: number }> | null;
  readonly lookAssetRefs: readonly string[];
  readonly photoAttribution: Readonly<{
    credit: string;
    pageUrl: string;
  }> | null;
  readonly photoAttributions: readonly Readonly<AgentPhotoAttribution>[];
}
export interface AgentComponentItem {
  readonly kind: 'ui';
  readonly seq: number;
  readonly artifact: CurrentChatComponentArtifact;
}
export interface AgentNoticeItem {
  readonly kind: 'notice';
  readonly seq: number;
  readonly code: AgentSessionNoticeCode;
  readonly severity: 'info' | 'warning' | 'error';
}
export interface AgentChildItem {
  readonly kind: 'child';
  readonly childSessionId: string;
  readonly toolCallId: string | null;
  readonly index: number | null;
  readonly name: string | null;
  readonly brief: string | null;
  readonly frameId: string | null;
  readonly done: boolean;
  readonly recovering?: boolean;
  readonly status: AgentSubagentStatus;
  readonly code: AgentTurnFailureCode | null;
  readonly items: readonly AgentTimelineItem[];
}
export type AgentTimelineItem =
  | AgentStandaloneActivity
  | AgentTextItem
  | AgentUserMessageItem
  | AgentToolItem
  | AgentNoticeItem
  | AgentComponentItem
  | AgentChildItem;
export interface AgentTimelineTurn {
  readonly turnId: string;
  readonly ordinal: number | null;
  readonly queuedAtMs?: number | null;
  readonly userText: string | null;
  readonly presentation?: import('@repo/api-contracts').AgentMessagePresentation;
  readonly editorContext?: AgentEditorContext;
  readonly fileDeviceId?: string;
  readonly attachmentIds: readonly string[];
  readonly fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
  readonly localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
  readonly phase: AgentTurnPhase;
  readonly recovering?: boolean;
  readonly startedAtMs: number | null;
  readonly pausedAtMs?: number | null;
  readonly pausedDurationMs?: number;
  readonly endedAtMs: number | null;
  readonly failureCode: AgentTurnFailureCode | null;
  readonly failureMessage?: string;
  readonly usageLimitResetsAt?: number;
  readonly items: readonly AgentTimelineItem[];
  readonly pendingMessages?: readonly AgentUserMessageItem[];
  readonly activity?: AgentActivityTrace;
  readonly undone: Readonly<{
    result: 'undone' | 'partial';
    reverted: number;
    skipped: number;
    seq: number;
  }> | null;
}
export interface AgentTimeline {
  readonly lastSeq: number;
  readonly artifacts?: readonly AgentArtifactEntry[];
  readonly turns: readonly AgentTimelineTurn[];
}

export const EMPTY_AGENT_TIMELINE: AgentTimeline = { lastSeq: 0, turns: [] };
const newChild = (childSessionId: string): AgentChildItem => ({
  kind: 'child',
  childSessionId,
  toolCallId: null,
  index: null,
  name: null,
  brief: null,
  frameId: null,
  done: false,
  status: 'running',
  code: null,
  items: [],
});

export function isTerminalPhase(phase: AgentTurnPhase): boolean {
  return phase === 'completed' || phase === 'failed' || phase === 'cancelled';
}

function replaceAt<T>(
  items: readonly T[],
  index: number,
  item: T,
): readonly T[] {
  return [...items.slice(0, index), item, ...items.slice(index + 1)];
}

function settleItems(
  items: readonly AgentTimelineItem[],
): readonly AgentTimelineItem[] {
  return items.map((item) => {
    if (item.kind === 'activity' && item.status === 'running')
      return { ...item, status: 'interrupted' };
    if (item.kind === 'text')
      return item.final ? item : { ...item, final: true };
    if (item.kind === 'child')
      return { ...item, items: settleItems(item.items) };
    return item;
  });
}

function hasMessageBoundary(
  items: readonly AgentTimelineItem[],
  index: number,
  text: AgentTextItem,
): boolean {
  // Native deltas identify the reply they belong to, even if delivery happened
  // before its final delta. Only a new reply belongs below the user message.
  return items.slice(index + 1).some(
    (item) => item.kind === 'activity' ||
      (item.kind === 'user-message' && text.messageId === undefined),
  );
}

function userMessage(
  payload: Extract<AgentTimelineEventPayload, { kind: 'message.received' }>,
): AgentUserMessageItem {
  return {
    kind: 'user-message',
    messageId: payload.messageId,
    text: payload.text,
    ...(payload.presentation ? { presentation: payload.presentation } : {}),
    attachmentIds: payload.attachmentIds,
    ...(payload.fileMentions?.length ? { fileMentions: payload.fileMentions } : {}),
    ...(payload.localFiles?.length ? { localFiles: payload.localFiles } : {}),
  };
}

function newTool(toolCallId: string, name: string): AgentToolItem {
  return {
    kind: 'tool',
    toolCallId,
    name,
    subject: null,
    count: 0,
    status: 'running',
    changedIds: [],
    lint: null,
    lookAssetRefs: [],
    photoAttribution: null,
    photoAttributions: [],
  };
}

function upsertTool(
  items: readonly AgentTimelineItem[],
  toolCallId: string,
  create: () => AgentToolItem,
  update: (tool: AgentToolItem) => AgentToolItem,
): readonly AgentTimelineItem[] {
  const index = items.findIndex(
    (item) => item.kind === 'tool' && item.toolCallId === toolCallId,
  );
  return index < 0
    ? [...items, update(create())]
    : replaceAt(items, index, update(items[index] as AgentToolItem));
}

function applyItem(
  items: readonly AgentTimelineItem[],
  payload: AgentTimelineEventPayload,
  seq: number,
  artifactSeq?: number,
): readonly AgentTimelineItem[] {
  switch (payload.kind) {
    case 'context.compaction': {
      const index = items.findLastIndex(
        (item) =>
          item.kind === 'activity' &&
          item.name === 'compaction' &&
          item.status === 'running',
      );
      if (payload.status === 'running')
        return index < 0
          ? [
              ...items,
              { kind: 'activity', name: 'compaction', seq, status: 'running' },
            ]
          : items;
      const item = items[index];
      return item?.kind === 'activity'
        ? replaceAt(items, index, { ...item, status: 'completed' })
        : items;
    }
    case 'message.received':
      return items.some(
        (item) =>
          item.kind === 'user-message' && item.messageId === payload.messageId,
      )
        ? items
        : [...items, userMessage(payload)];
    case 'message.delta': {
      const imageContext = artifactSeq === undefined ? {} : { artifactSeq };
      const identity =
        payload.messageId === undefined ? {} : { messageId: payload.messageId };
      const index = items.findLastIndex(
        (item) => item.kind === 'text' && item.step === payload.step,
      );
      if (index < 0)
        return [
          ...items,
          {
            kind: 'text',
            ...imageContext,
            ...identity,
            step: payload.step,
            attempt: payload.attempt,
            text: payload.delta,
            final: false,
          },
        ];
      const text = items[index] as AgentTextItem;
      if (text.final || payload.attempt < text.attempt) return items;
      if (payload.attempt > text.attempt) {
        // Retried steps replace only assistant output; accepted user messages survive.
        const retried: AgentTextItem = {
          kind: 'text',
          ...imageContext,
          step: payload.step,
          ...identity,
          attempt: payload.attempt,
          text: payload.delta,
          final: false,
        };
        if (
          hasMessageBoundary(items, index, text) ||
          (payload.messageId !== undefined &&
            payload.messageId !== text.messageId)
        )
          return [
            ...items.filter(
              (item) => item.kind !== 'text' || item.step !== payload.step,
            ),
            { ...retried, segmentSeq: seq },
          ];
        return items.flatMap((item, position) =>
          item.kind === 'text' && item.step === payload.step
            ? position === index
              ? [retried]
              : []
            : [item],
        );
      }
      if (
        hasMessageBoundary(items, index, text) ||
        (payload.messageId !== undefined &&
          payload.messageId !== text.messageId)
      )
        return [
          ...items,
          {
            kind: 'text',
            ...imageContext,
            step: payload.step,
            segmentSeq: seq,
            ...identity,
            attempt: payload.attempt,
            text: payload.delta,
            final: false,
          },
        ];
      return replaceAt(items, index, {
        ...text,
        ...imageContext,
        text: text.text + payload.delta,
      });
    }
    case 'message.completed': {
      const imageContext = artifactSeq === undefined ? {} : { artifactSeq };
      const index = items.findLastIndex(
        (item) => item.kind === 'text' && item.step === payload.step,
      );
      if (index < 0)
        return [
          ...items,
          {
            kind: 'text',
            ...imageContext,
            step: payload.step,
            attempt: 1,
            text: payload.text,
            final: true,
          },
        ];
      const text = items[index] as AgentTextItem;
      if (text.final) return items;
      const boundaryAfterLast = hasMessageBoundary(items, index, text);
      let offset = 0;
      // Completion contains the full step, including text before steering. Reconcile
      // it over the existing segment boundaries instead of repeating that prefix.
      const completed = items.map((item, position) => {
        if (item.kind !== 'text' || item.step !== payload.step) return item;
        const end =
          position === index && !boundaryAfterLast
            ? payload.text.length
            : offset + item.text.length;
        const updated = {
          ...item,
          ...(position === index && !boundaryAfterLast ? imageContext : {}),
          text: payload.text.slice(offset, end),
          final: true,
        };
        offset = end;
        return updated;
      });
      return offset < payload.text.length
        ? [
            ...completed,
            {
              kind: 'text',
              ...imageContext,
              step: payload.step,
              segmentSeq: seq,
              attempt: text.attempt,
              text: payload.text.slice(offset),
              final: true,
            },
          ]
        : completed;
    }
    case 'message.retracted':
      return items.filter(
        (item) => item.kind !== 'text' || item.step !== payload.step,
      );
    case 'tool.started':
      return upsertTool(
        items,
        payload.toolCallId,
        () => newTool(payload.toolCallId, payload.name),
        (tool) => ({
          ...tool,
          name: payload.name,
          subject: payload.subject,
          count: payload.count,
          activitySeq: tool.activitySeq ?? seq,
        }),
      );
    case 'tool.completed':
      return upsertTool(
        items,
        payload.toolCallId,
        () => newTool(payload.toolCallId, payload.name),
        (tool) => ({
          ...tool,
          status: 'completed',
          subject: payload.subject,
          count: payload.count,
          changedIds: payload.changedIds,
          lint: payload.lint,
          photoAttribution: payload.photoAttribution ?? null,
          photoAttributions:
            payload.photoAttributions ??
            (payload.photoAttribution ? [payload.photoAttribution] : []),
        }),
      );
    case 'tool.failed':
      return upsertTool(
        items,
        payload.toolCallId,
        () => newTool(payload.toolCallId, payload.name),
        (tool) => ({ ...tool, status: 'failed' }),
      );
    case 'artifact.available':
      if (payload.artifact.kind === 'ui') {
        const index = items.findIndex(
          (item) =>
            item.kind === 'ui' && item.artifact.id === payload.artifact.id,
        );
        const component: AgentComponentItem = {
          kind: 'ui',
          seq,
          artifact: payload.artifact,
        };
        return index < 0
          ? [...items, component]
          : replaceAt(items, index, component);
      }
      return upsertTool(
        items,
        payload.toolCallId,
        () => ({ ...newTool(payload.toolCallId, 'look'), status: 'completed' }),
        (tool) =>
          tool.lookAssetRefs.includes(
            payload.artifact.kind === 'image'
              ? payload.artifact.assetRef
              : `artifact:${payload.artifact.id}`,
          )
            ? tool
            : {
                ...tool,
                lookAssetRefs: [
                  ...tool.lookAssetRefs,
                  payload.artifact.kind === 'image'
                    ? payload.artifact.assetRef
                    : `artifact:${payload.artifact.id}`,
                ],
              },
      );
    case 'notice':
      return [
        ...items,
        { kind: 'notice', seq, code: payload.code, severity: payload.severity },
      ];
    case 'agent.spawned': {
      const index = items.findIndex(
        (item) =>
          item.kind === 'child' &&
          item.childSessionId === payload.childSessionId,
      );
      const child =
        index < 0
          ? newChild(payload.childSessionId)
          : (items[index] as AgentChildItem);
      const updated = {
        ...child,
        toolCallId: payload.toolCallId,
        index: payload.index,
        name: payload.name,
        brief: payload.brief,
        frameId: payload.frameId,
      };
      return index < 0 ? [...items, updated] : replaceAt(items, index, updated);
    }
    case 'agent.completed':
      return items.map((item) =>
        item.kind === 'child' && item.childSessionId === payload.childSessionId
          ? {
              ...item,
              done: true,
              recovering: false,
              status: payload.status,
              code: payload.code,
              frameId: payload.frameId,
              items: settleItems(item.items),
            }
          : item,
      );
    default:
      return items;
  }
}

function applyToChild(
  items: readonly AgentTimelineItem[],
  path: readonly string[],
  payload: AgentTimelineEventPayload,
  seq: number,
  artifactSeq?: number,
): readonly AgentTimelineItem[] {
  const childSessionId = path[0];
  if (childSessionId === undefined) return items;
  const index = items.findIndex(
    (item) => item.kind === 'child' && item.childSessionId === childSessionId,
  );
  const child: AgentChildItem =
    index < 0 ? newChild(childSessionId) : (items[index] as AgentChildItem);
  if (
    child.done &&
    (payload.kind === 'device.recovery' ||
      payload.kind === 'context.compaction' ||
      (path.length === 1 &&
        (payload.kind === 'message.delta' ||
          payload.kind === 'message.completed')))
  )
    return items;
  const terminal =
    payload.kind === 'turn.completed' ||
    payload.kind === 'turn.failed' ||
    payload.kind === 'turn.cancelled';
  const next: AgentChildItem =
    path.length > 1
      ? {
          ...child,
          items: applyToChild(
            child.items,
            path.slice(1),
            payload,
            seq,
            artifactSeq,
          ),
        }
      : terminal
        ? {
            ...child,
            done: true,
            recovering: false,
            status:
              child.status === 'running'
                ? payload.kind === 'turn.completed'
                  ? 'completed'
                  : payload.kind === 'turn.failed'
                    ? 'failed'
                    : 'cancelled'
                : child.status,
            code: payload.kind === 'turn.failed' ? payload.code : child.code,
            items: settleItems(child.items),
          }
        : {
            ...child,
            ...(payload.kind === 'device.recovery'
              ? { recovering: payload.status === 'running' }
              : {}),
            items: applyItem(child.items, payload, seq, artifactSeq),
          };
  return index < 0 ? [...items, next] : replaceAt(items, index, next);
}

function eventTimeMs(createdAt: string): number | null {
  const parsed = Date.parse(createdAt);
  return Number.isFinite(parsed) ? parsed : null;
}

function applyToTurn(
  turn: AgentTimelineTurn,
  payload: AgentTimelineEventPayload,
  seq: number,
  createdAt: string,
  artifactSeq?: number,
): AgentTimelineTurn {
  if (
    isTerminalPhase(turn.phase) &&
    (payload.kind === 'device.recovery' ||
      payload.kind === 'message.delta' ||
      payload.kind === 'message.completed')
  )
    return turn;
  switch (payload.kind) {
    case 'message.received': {
      if (!payload.pending)
        return { ...turn, items: applyItem(turn.items, payload, seq, artifactSeq) };
      const pending = turn.pendingMessages ?? [];
      return pending.some((item) => item.messageId === payload.messageId) ||
        turn.items.some((item) => item.kind === 'user-message' && item.messageId === payload.messageId)
        ? turn
        : { ...turn, pendingMessages: [...pending, userMessage(payload)] };
    }
    case 'message.delivered': {
      const pending = turn.pendingMessages;
      if (!pending) return turn;
      const message = pending.find((item) => item.messageId === payload.messageId);
      if (!message) return turn;
      return {
        ...turn,
        pendingMessages: pending.filter((item) => item !== message),
        items: [...turn.items, message],
      };
    }
    case 'device.recovery':
      return { ...turn, recovering: payload.status === 'running' };
    case 'turn.queued':
      return {
        ...turn,
        ordinal: payload.ordinal,
        queuedAtMs: turn.queuedAtMs ?? eventTimeMs(createdAt),
        userText: payload.text,
        ...(payload.presentation ? { presentation: payload.presentation } : {}),
        ...(payload.editorContext
          ? { editorContext: payload.editorContext }
          : {}),
        attachmentIds: payload.attachmentIds,
        ...(payload.fileMentions?.length
          ? { fileMentions: payload.fileMentions }
          : {}),
        ...(payload.localFiles?.length
          ? { localFiles: payload.localFiles }
          : {}),
      };
    case 'turn.started':
      return {
        ...turn,
        ...(payload.fileDeviceId ? { fileDeviceId: payload.fileDeviceId } : {}),
        ordinal: payload.ordinal,
        phase: isTerminalPhase(turn.phase) ? turn.phase : 'running',
        startedAtMs: turn.startedAtMs ?? eventTimeMs(createdAt),
      };
    case 'turn.paused':
      return isTerminalPhase(turn.phase) || turn.phase === 'paused' ? turn : {
        ...turn,
        phase: 'paused',
        pausedAtMs: eventTimeMs(createdAt),
        recovering: false,
        items: settleItems(turn.items),
      };
    case 'turn.resumed': {
      if (turn.phase !== 'paused') return turn;
      const resumedAtMs = eventTimeMs(createdAt);
      const pauseDuration = turn.startedAtMs !== null &&
        turn.pausedAtMs != null && resumedAtMs !== null
        ? Math.max(0, resumedAtMs - turn.pausedAtMs)
        : 0;
      return {
        ...turn,
        phase: 'running',
        startedAtMs: turn.startedAtMs ?? resumedAtMs,
        pausedAtMs: null,
        pausedDurationMs: (turn.pausedDurationMs ?? 0) + pauseDuration,
      };
    }
    case 'turn.completed':
      return {
        ...turn,
        phase: 'completed',
        recovering: false,
        endedAtMs: eventTimeMs(createdAt),
        items: settleItems(turn.items),
      };
    case 'turn.failed':
      return {
        ...turn,
        phase: 'failed',
        recovering: false,
        endedAtMs: eventTimeMs(createdAt),
        failureCode: payload.code,
        ...(payload.failureMessage === undefined ? {} : { failureMessage: payload.failureMessage }),
        ...(payload.usageLimitResetsAt === undefined
          ? {}
          : { usageLimitResetsAt: payload.usageLimitResetsAt }),
        items: settleItems(turn.items),
      };
    case 'turn.cancelled':
      return {
        ...turn,
        phase: 'cancelled',
        recovering: false,
        endedAtMs: eventTimeMs(createdAt),
        items: settleItems(turn.items),
      };
    case 'turn.undone':
      return {
        ...turn,
        undone: {
          result: payload.result,
          reverted: payload.reverted,
          skipped: payload.skipped,
          seq,
        },
      };
    case 'review.lint':
      return turn;
    default:
      return {
        ...turn,
        items: applyItem(turn.items, payload, seq, artifactSeq),
      };
  }
}

function newTurn(turnId: string): AgentTimelineTurn {
  return {
    turnId,
    ordinal: null,
    userText: null,
    attachmentIds: [],
    phase: 'queued',
    startedAtMs: null,
    endedAtMs: null,
    failureCode: null,
    items: [],
    undone: null,
  };
}

export function foldAgentEvent(
  timeline: AgentTimeline,
  event: AgentTimelineEvent,
): AgentTimeline {
  if (event.seq <= timeline.lastSeq) return timeline;
  if (event.turnId === null) return { ...timeline, lastSeq: event.seq };
  const artifacts =
    event.payload.kind === 'artifact.available'
      ? [
          ...(timeline.artifacts ?? []),
          { seq: event.seq, artifact: event.payload.artifact },
        ]
      : timeline.artifacts;
  // Child events retain their own turn id in the journal. The root's earlier
  // agent.spawned event identifies the parent card in this shared event log.
  const childSessionId = event.sessionPath[0];
  const byTurnId = timeline.turns.findIndex(
    (turn) => turn.turnId === event.turnId,
  );
  const index =
    byTurnId >= 0 || childSessionId === undefined
      ? byTurnId
      : timeline.turns.findIndex((turn) =>
          containsChild(turn.items, childSessionId),
        );
  const current = index < 0 ? newTurn(event.turnId) : timeline.turns[index];
  if (
    isTerminalPhase(current.phase) &&
    (event.payload.kind === 'context.compaction' ||
      event.payload.kind === 'device.recovery')
  )
    return { ...timeline, lastSeq: event.seq };
  // User-facing cards follow publication order in the visible turn, even
  // when a child session produced them.
  const publishesCard =
    event.payload.kind === 'artifact.available' &&
    event.payload.artifact.kind === 'ui';
  const projected =
    event.sessionPath.length === 0 || publishesCard
      ? applyToTurn(
          current,
          event.payload,
          event.seq,
          event.createdAt,
          artifacts?.length ? event.seq : undefined,
        )
      : {
          ...current,
          items: applyToChild(
            current.items,
            event.sessionPath,
            event.payload,
            event.seq,
            artifacts?.length ? event.seq : undefined,
          ),
        };
  const activity = projectAgentActivity(
    current,
    projected,
    event.payload,
    event.seq,
    event.sessionPath,
  );
  const updated = activity ? { ...projected, activity } : projected;
  return {
    lastSeq: event.seq,
    ...(artifacts ? { artifacts } : {}),
    turns:
      index < 0
        ? [...timeline.turns, updated]
        : replaceAt(timeline.turns, index, updated),
  };
}

function containsChild(
  items: readonly AgentTimelineItem[],
  childSessionId: string,
): boolean {
  return items.some(
    (item) =>
      item.kind === 'child' &&
      (item.childSessionId === childSessionId ||
        containsChild(item.items, childSessionId)),
  );
}

export function foldAgentEvents(
  timeline: AgentTimeline,
  events: readonly AgentTimelineEvent[],
): AgentTimeline {
  return events.reduce(foldAgentEvent, timeline);
}

export function activeAgentTurn(
  timeline: AgentTimeline,
): AgentTimelineTurn | null {
  return timeline.turns.find((turn) => !isTerminalPhase(turn.phase)) ?? null;
}
