import type { AgentArtifactEntry } from './agentArtifacts';
import type { CanvasReferenceDraftState } from './agentDraft';
import type {
  AgentArtifact,
  AgentAvailabilityDiagnostic,
  AgentPhotoAttribution,
  AgentSessionModelOption,
} from '@repo/api-contracts';
import type { PickedFile } from '@/platform';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  AGENT_TOOL_STATUS_LABELS,
  AGENT_SUBAGENT_STATUS_LABELS,
  AGENT_TURN_CANCELLED_NOTICE,
  agentChildCardLabel,
  agentSessionNotice,
  agentToolCardDetail,
  agentToolCardDetailSeverity,
  agentToolCardLabel,
  agentTurnFailureNotice,
  agentServerUndoNotice,
  type AgentToolCardStatus,
  type AiNotice,
  type AiNoticeSeverity,
} from '@/features/ai-agent/domain/aiNotices';
import type {
  AgentTimeline,
  AgentTimelineItem,
  AgentTimelineTurn,
  AgentTurnPhase,
  AgentSubagentStatus,
} from './agentTimeline';
import type { AgentActivityTrace } from './agentActivity';
import { agentTimelineItemKey } from './agentTimelineItemKey';
import {
  AGENT_STANDALONE_ACTIVITIES,
  type AgentStandaloneActivity,
} from './agentStandaloneActivity';
import { activityLabelForStatus } from '@/features/ai-agent/domain/activityLabels';
import { isInternalAgentTool } from './agentInternalEvents';

export type AgentChatItemView =
  | Readonly<
      Omit<AgentStandaloneActivity, 'seq'> & { key: string; label: string }
    >
  | Readonly<{
      kind: 'text';
      key: string;
      text: string;
      streaming: boolean;
      artifactSeq?: number;
      fileDeviceId?: string;
    }>
  | Readonly<{
      kind: 'user-message';
      key: string;
      text: string;
      attachmentCount: number;
      readonly fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
      readonly localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
    }>
  | Readonly<{
      kind: 'tool';
      key: string;
      label: string;
      statusLabel: string | null;
      status: AgentToolCardStatus;
      detail: string | null;
      detailSeverity?: AiNoticeSeverity;
      changedIds: readonly string[];
      lookAssetRefs: readonly string[];
      name: string;
      photoAttribution: Readonly<{ credit: string; pageUrl: string }> | null;
      photoAttributions?: readonly Readonly<AgentPhotoAttribution>[];
      subagents: readonly Extract<AgentChatItemView, { kind: 'child' }>[];
    }>
  | Readonly<{
      kind: 'ui';
      key: string;
      seq: number;
      artifact: Extract<AgentArtifact, { kind: 'ui' }>;
    }>
  | Readonly<{ kind: 'notice'; key: string; notice: AiNotice }>
  | Readonly<{
      kind: 'child';
      key: string;
      label: string;
      status: AgentSubagentStatus;
      statusLabel: string | null;
      done: boolean;
      childSessionId: string;
      frameId: string | null;
      brief: string | null;
      items: readonly AgentChatItemView[];
    }>;

export interface AgentChatTurnView {
  readonly turnId: string;
  readonly userText: string | null;
  readonly attachmentCount: number;
  readonly fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
  readonly localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
  readonly pending: boolean;
  readonly phase: AgentTurnPhase;
  readonly recovering?: boolean;
  readonly timing: Readonly<{
    startedAtMs: number;
    endedAtMs: number | null;
  }> | null;
  readonly items: readonly AgentChatItemView[];
  readonly pendingMessages?: readonly AgentChatItemView[];
  readonly activity?: AgentActivityTrace;
  readonly outcome: AiNotice | null;
}

export interface AgentChatState {
  readonly turns: readonly AgentChatTurnView[];
  readonly artifacts?: readonly AgentArtifactEntry[];
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
  readonly selectedModelId: string;
  readonly modelLocked: boolean;
  readonly allowedModelIds?: readonly string[];
  readonly running: boolean;
  readonly paused?: boolean;
  readonly connectionLost?: boolean;
  readonly sending: boolean;
  readonly draft: string;
  readonly attachments: readonly AiAttachmentRef[];
  /** Whether the composer offers attachments (absent: it does). Local uploads require helper routing. */
  readonly attachmentsAvailable?: boolean;
  readonly notices: readonly AiNotice[];
  readonly title: string | null;
  /** The session's history is still being replayed; its turns are not shown yet. */
  readonly loading: boolean;
}
export interface AgentChatActions {
  setDraft(text: string): void;
  addAttachments(
    onAdded?: (attachments: readonly AiAttachmentRef[]) => void,
  ): Promise<void>;
  syncDraftAttachments(attachments: readonly AiAttachmentRef[]): void;
  addPickedFiles(files: readonly PickedFile[]): readonly AiAttachmentRef[];
  attachLink(url: string): void;
  removeAttachment(attachmentId: string): void;
  send(text: string): Promise<boolean>;
  stop(): void;
  resume?(): void;
  undoTurn(turnId: string): Promise<void>;
  retryTurn(turnId: string): Promise<boolean>;
  retryConnection(): void;
  selectModel(modelId: string): void;
  selectLayers(ids: readonly string[]): void;
  zoomToFrame(frameId: string): void;
  reloadModels(): void;
  dismissNotice(): void;
}
export interface AgentChatMeta {
  readonly canvasReferenceState?: CanvasReferenceDraftState;
  readonly sessionId: string | null;
  readonly undoableTurnIds: ReadonlySet<string>;
  readonly retryableTurnId: string | null;
}
export interface AgentChatValue {
  readonly state: AgentChatState;
  readonly actions: AgentChatActions;
  readonly meta: AgentChatMeta;
}

function itemViews(
  items: readonly AgentTimelineItem[],
  turnId: string,
  prefix: string,
  fileDeviceId?: string,
): readonly AgentChatItemView[] {
  const childPositions = new Map(
    items
      .filter((item) => item.kind === 'child')
      .map((item, index) => [item.childSessionId, index]),
  );
  const attached = new Map<
    string,
    Extract<AgentTimelineItem, { kind: 'child' }>[]
  >();
  for (const item of items) {
    if (
      item.kind !== 'child' ||
      item.toolCallId === null ||
      !items.some(
        (candidate) =>
          candidate.kind === 'tool' && candidate.toolCallId === item.toolCallId,
      )
    )
      continue;
    const list = attached.get(item.toolCallId) ?? [];
    list.push(item);
    attached.set(item.toolCallId, list);
  }
  const childView = (
    item: Extract<AgentTimelineItem, { kind: 'child' }>,
  ): Extract<AgentChatItemView, { kind: 'child' }> => ({
    kind: 'child',
    key: `${prefix}${agentTimelineItemKey(item)}`,
    label:
      item.name ??
      agentChildCardLabel(
        item.index ?? childPositions.get(item.childSessionId) ?? 0,
      ),
    statusLabel:
      item.recovering && !item.done
        ? 'Recovering connection'
        : AGENT_SUBAGENT_STATUS_LABELS[item.status],
    status: item.status,
    done: item.done,
    childSessionId: item.childSessionId,
    frameId: item.frameId,
    brief: item.brief,
    items: itemViews(
      item.items,
      turnId,
      `${prefix}${item.childSessionId}/`,
      fileDeviceId,
    ),
  });
  return items.flatMap((item): AgentChatItemView[] => {
    switch (item.kind) {
      case 'activity':
        return [
          {
            kind: 'activity',
            name: item.name,
            key: `${prefix}${agentTimelineItemKey(item)}`,
            status: item.status,
            label: activityLabelForStatus(
              AGENT_STANDALONE_ACTIVITIES[item.name],
              item.status,
            ),
          },
        ];
      case 'user-message':
        return [
          {
            kind: 'user-message',
            key: `${prefix}${agentTimelineItemKey(item)}`,
            text: item.text,
            attachmentCount: item.attachmentIds.length,
            ...(item.fileMentions?.length
              ? { fileMentions: item.fileMentions }
              : {}),
            ...(item.localFiles?.length ? { localFiles: item.localFiles } : {}),
          },
        ];
      case 'text':
        return [
          {
            kind: 'text',
            key: `${prefix}${agentTimelineItemKey(item)}`,
            text: item.text,
            streaming: !item.final,
            ...(fileDeviceId ? { fileDeviceId } : {}),
            ...(item.artifactSeq === undefined
              ? {}
              : { artifactSeq: item.artifactSeq }),
          },
        ];
      case 'tool': {
        if (isInternalAgentTool(item.name)) return [];
        const detailSeverity = agentToolCardDetailSeverity(item);
        return [
          {
            kind: 'tool',
            key: `${prefix}${agentTimelineItemKey(item)}`,
            label: agentToolCardLabel(item),
            statusLabel: AGENT_TOOL_STATUS_LABELS[item.status],
            status: item.status,
            detail: agentToolCardDetail(item),
            ...(detailSeverity === 'info' ? {} : { detailSeverity }),
            changedIds: item.changedIds,
            lookAssetRefs: item.lookAssetRefs,
            name: item.name,
            photoAttribution: item.photoAttribution,
            ...(item.photoAttributions.length
              ? { photoAttributions: item.photoAttributions }
              : {}),
            subagents: (attached.get(item.toolCallId) ?? [])
              .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
              .map(childView),
          },
        ];
      }
      case 'ui':
        return [{ ...item, key: `${prefix}${agentTimelineItemKey(item)}` }];
      case 'notice':
        if (item.code === 'lint-unavailable') return [];
        return [
          {
            kind: 'notice',
            key: `${prefix}${agentTimelineItemKey(item)}`,
            notice: agentSessionNotice(
              item.code,
              item.severity,
              `${turnId}:${item.seq}`,
            ),
          },
        ];
      case 'child': {
        return item.toolCallId !== null &&
          attached.get(item.toolCallId)?.includes(item)
          ? []
          : [childView(item)];
      }
    }
  });
}

function outcome(turn: AgentTimelineTurn): AiNotice | null {
  if (turn.undone) return agentServerUndoNotice(turn.undone);
  if (turn.phase === 'failed')
    return agentTurnFailureNotice(turn.failureCode ?? 'internal', turn.usageLimitResetsAt);
  if (turn.phase === 'cancelled') return AGENT_TURN_CANCELLED_NOTICE;
  return null;
}

function publicActivity(
  trace: AgentActivityTrace | undefined,
  items: readonly AgentChatItemView[],
): AgentActivityTrace | undefined {
  if (!trace) return undefined;
  const visible = new Set<string>();
  const visit = (views: readonly AgentChatItemView[]) => {
    for (const item of views) {
      visible.add(item.key);
      if (item.kind === 'child') visit(item.items);
      if (item.kind === 'tool') visit(item.subagents);
    }
  };
  visit(items);
  const allowed = (entry: AgentActivityTrace['entries'][number]) =>
    entry.kind === 'status' || visible.has(entry.key);
  const entries = trace.entries.filter(allowed);
  const current = trace.current && allowed(trace.current) ? trace.current : null;
  return entries.length === trace.entries.length && current === trace.current
    ? trace
    : { entries, current };
}

// Each immutable timeline turn owns its cached view through a weak key. A new
// turn object invalidates it; pending text is checked separately on every read.
// Retired turns and their views are released together, without a process cache.
const turnViews = new WeakMap<AgentTimelineTurn, AgentChatTurnView>();

/** The timeline in the words the chat shows; messages accepted but not yet logged come last. */
export function buildAgentChatView(
  input: Readonly<{
    timeline: AgentTimeline;
    pending: readonly Readonly<{
      turnId: string;
      text: string;
      attachmentIds?: readonly string[];
      fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
      localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
    }>[];
  }>,
): readonly AgentChatTurnView[] {
  const pendingTurns = new Map(
    input.pending.map((turn) => [turn.turnId, turn]),
  );
  const logged = input.timeline.turns.map((turn): AgentChatTurnView => {
    const userText =
      turn.userText ?? pendingTurns.get(turn.turnId)?.text ?? null;
    const pending =
      turn.userText === null ? pendingTurns.get(turn.turnId) : undefined;
    const fileMentions = pending?.fileMentions ?? turn.fileMentions;
    const localFiles = pending?.localFiles ?? turn.localFiles;
    const cached = turnViews.get(turn);
    const attachmentCount =
      turn.userText === null
        ? (pendingTurns.get(turn.turnId)?.attachmentIds?.length ??
          turn.attachmentIds.length)
        : turn.attachmentIds.length;
    if (
      cached &&
      cached.userText === userText &&
      cached.attachmentCount === attachmentCount &&
      cached.fileMentions === fileMentions &&
      cached.localFiles === localFiles
    )
      return cached;
    const items = itemViews(turn.items, turn.turnId, '', turn.fileDeviceId);
    const activity = publicActivity(turn.activity, items);
    const view: AgentChatTurnView = {
      turnId: turn.turnId,
      userText,
      attachmentCount,
      ...(fileMentions?.length ? { fileMentions } : {}),
      ...(localFiles?.length ? { localFiles } : {}),
      pending: false,
      phase: turn.phase,
      ...(turn.recovering ? { recovering: true } : {}),
      timing:
        turn.startedAtMs !== null &&
        (turn.phase === 'running' || turn.endedAtMs !== null)
          ? { startedAtMs: turn.startedAtMs, endedAtMs: turn.endedAtMs }
          : null,
      items,
      ...(turn.pendingMessages?.length
        ? { pendingMessages: itemViews(turn.pendingMessages, turn.turnId, '', turn.fileDeviceId) }
        : {}),
      ...(activity ? { activity } : {}),
      outcome: outcome(turn),
    };
    turnViews.set(turn, view);
    return view;
  });
  const known = new Set(input.timeline.turns.map((turn) => turn.turnId));
  const waiting = input.pending
    .filter((turn) => !known.has(turn.turnId))
    .map(
      (turn): AgentChatTurnView => ({
        turnId: turn.turnId,
        userText: turn.text,
        attachmentCount: turn.attachmentIds?.length ?? 0,
        ...(turn.fileMentions?.length
          ? { fileMentions: turn.fileMentions }
          : {}),
        ...(turn.localFiles?.length ? { localFiles: turn.localFiles } : {}),
        pending: true,
        phase: 'queued',
        timing: null,
        items: [],
        outcome: null,
      }),
    );
  return [...logged, ...waiting];
}
