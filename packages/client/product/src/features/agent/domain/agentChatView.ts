import type {
  AgentArtifactEntry,
  CurrentChatComponentArtifact,
} from './agentArtifacts';
import type { CanvasReferenceDraftState } from './agentDraft';
import type {
  AgentAvailabilityDiagnostic,
  AgentPhotoAttribution,
  AgentSessionModelOption,
} from '@repo/api-contracts';
import type { PickedFile } from '@/platform';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  AGENT_TOOL_STATUS_LABELS,
  AGENT_SUBAGENT_STATUS_LABELS,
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
      projectActivity?: 'check' | 'detail' | 'preview' | 'action';
      photoAttribution: Readonly<{ credit: string; pageUrl: string }> | null;
      photoAttributions?: readonly Readonly<AgentPhotoAttribution>[];
      subagents: readonly Extract<AgentChatItemView, { kind: 'child' }>[];
    }>
  | Readonly<{
      kind: 'ui';
      key: string;
      seq: number;
      artifact: CurrentChatComponentArtifact;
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
  readonly queuedAtMs?: number | null;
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
  readonly sessionModelId?: string;
  readonly hasConversationHistory?: boolean;
  readonly undoableTurnIds: ReadonlySet<string>;
  readonly retryableTurnId: string | null;
}
export interface AgentChatValue {
  readonly state: AgentChatState;
  readonly actions: AgentChatActions;
  readonly meta: AgentChatMeta;
}

const HIDDEN_AGENT_CHAT_TOOLS: ReadonlySet<string> = new Set([
  'wait_agents',
  'guide',
  'show_in_chat',
]);

type TimelineTool = Extract<AgentTimelineItem, { kind: 'tool' }>;

export function isProjectToolDetail(
  item: Extract<AgentChatItemView, { kind: 'tool' }>,
): boolean {
  return item.projectActivity === 'check' || item.projectActivity === 'detail';
}

function projectPreviewOutcomes(items: readonly AgentTimelineItem[]) {
  const outcomes = new Map<string, string>();
  for (const item of items) {
    if (
      item.kind !== 'tool' ||
      item.name !== 'code_project' ||
      item.status !== 'completed'
    )
      continue;
    const [action, outcome, attempt] = item.subject?.split(':') ?? [];
    if (
      action === 'get' &&
      attempt &&
      (outcome === 'ready' || outcome === 'failed' || outcome === 'stopped') &&
      !outcomes.has(attempt)
    )
      outcomes.set(attempt, outcome);
  }
  return outcomes;
}

function codeProjectChatTool(
  item: TimelineTool,
  outcomes: ReadonlyMap<string, string>,
) {
  const [action, outcome, attempt] = item.subject?.split(':') ?? [];
  if (action === 'get' || action === 'list')
    return { projectActivity: 'check' as const };
  if (
    action === 'set_preview_command' ||
    action === 'register_preview_process' ||
    action === 'get_sync' ||
    action === 'save_sync' ||
    action === 'remove_sync'
  )
    return { projectActivity: 'detail' as const };
  if (action !== 'open_preview') return { projectActivity: 'action' as const };
  const settled =
    outcome === 'waiting' && attempt ? outcomes.get(attempt) : undefined;
  return {
    projectActivity: 'preview' as const,
    ...(settled ? { subject: `open_preview:${settled}:${attempt}` } : {}),
  };
}

function itemViews(
  items: readonly AgentTimelineItem[],
  turnId: string,
  prefix: string,
  fileDeviceId?: string,
): readonly AgentChatItemView[] {
  const visibleItems = items.filter(
    (item) =>
      item.kind !== 'tool' ||
      (item.status !== 'failed' && !HIDDEN_AGENT_CHAT_TOOLS.has(item.name)),
  );
  const previewOutcomes = projectPreviewOutcomes(visibleItems);
  const childPositions = new Map(
    visibleItems
      .filter((item) => item.kind === 'child')
      .map((item, index) => [item.childSessionId, index]),
  );
  const attached = new Map<
    string,
    Extract<AgentTimelineItem, { kind: 'child' }>[]
  >();
  for (const item of visibleItems) {
    if (
      item.kind !== 'child' ||
      item.toolCallId === null ||
      !visibleItems.some(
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
  return visibleItems.flatMap((item): AgentChatItemView[] => {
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
        if (item.presentation === 'hidden') return [];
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
        const detailSeverity = agentToolCardDetailSeverity(item);
        const project =
          item.name === 'code_project'
            ? codeProjectChatTool(item, previewOutcomes)
            : undefined;
        return [
          {
            kind: 'tool',
            key: `${prefix}${agentTimelineItemKey(item)}`,
            label: agentToolCardLabel({
              name: item.name,
              subject:
                (project?.projectActivity === 'preview'
                  ? project.subject
                  : undefined) ?? item.subject,
              count: item.count,
              status: item.status,
              hasPreview: item.lookAssetRefs.length > 0,
            }),
            statusLabel: AGENT_TOOL_STATUS_LABELS[item.status],
            status: item.status,
            detail: agentToolCardDetail(item),
            ...(detailSeverity === 'info' ? {} : { detailSeverity }),
            changedIds: item.changedIds,
            lookAssetRefs: item.lookAssetRefs,
            name: item.name,
            ...(project ? { projectActivity: project.projectActivity } : {}),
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
    return agentTurnFailureNotice(turn.failureCode ?? 'internal', turn.usageLimitResetsAt, turn.failureMessage);
  return null;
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
      presentation?: import('@repo/api-contracts').AgentMessagePresentation;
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
    const pending =
      turn.userText === null ? pendingTurns.get(turn.turnId) : undefined;
    const userText =
      (turn.presentation ?? pending?.presentation) === 'hidden'
        ? null
        : (turn.userText ?? pending?.text ?? null);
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
    const stoppedAtMs = turn.pausedAtMs ?? turn.endedAtMs;
    const view: AgentChatTurnView = {
      turnId: turn.turnId,
      queuedAtMs: turn.queuedAtMs,
      userText,
      attachmentCount,
      ...(fileMentions?.length ? { fileMentions } : {}),
      ...(localFiles?.length ? { localFiles } : {}),
      pending: false,
      phase: turn.phase,
      ...(turn.recovering ? { recovering: true } : {}),
      timing:
        turn.startedAtMs !== null &&
        (turn.phase === 'running' || stoppedAtMs !== null)
          ? {
              // Offset the clock by time already spent paused, including on replay.
              startedAtMs: turn.startedAtMs + (turn.pausedDurationMs ?? 0),
              endedAtMs: stoppedAtMs,
            }
          : null,
      items: itemViews(turn.items, turn.turnId, '', turn.fileDeviceId),
      ...(turn.pendingMessages?.length
        ? { pendingMessages: itemViews(turn.pendingMessages, turn.turnId, '', turn.fileDeviceId) }
        : {}),
      ...(turn.activity ? { activity: turn.activity } : {}),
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
        userText: turn.presentation === 'hidden' ? null : turn.text,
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
