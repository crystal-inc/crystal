import type {
  AgentArtifactEntry,
  CurrentChatComponentArtifact,
} from './agentArtifacts';
import type { CanvasReferenceDraftState } from './agentDraft';
import {
  AGENT_REQUEST_FAILURE_CODES,
  USER_MCP_TOOL_NAME,
  parseAgentRequestToolName,
  type AgentApprovalAnswer,
  type AgentAvailabilityDiagnostic,
  type AgentPhotoAttribution,
  type AgentSessionModelOption,
  type AgentUserAnswer,
  type AgentUserRequest,
  type PendingAgentUserRequest,
} from '@repo/api-contracts';
import type { PickedFile } from '@/platform';
import type { AgentModelCatalogStatus } from '@/features/ai-agent/domain/aiNotices';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  AGENT_TOOL_STATUS_LABELS,
  AGENT_REQUEST_DETAILS,
  agentRequestRowLabel,
  AGENT_SUBAGENT_STATUS_LABELS,
  agentChildCardLabel,
  agentSessionNotice,
  agentToolCardLabel,
  agentTurnFailureNotice,
  agentTurnOutcomeNotice,
  type AgentToolCardStatus,
  type AiNotice,
  type AiNoticeSeverity,
  userMcpSignInNotice,
} from '@/features/ai-agent/domain/aiNotices';
import {
  isTerminalPhase,
  type AgentTimeline,
  type AgentTimelineItem,
  type AgentTimelineTurn,
  type AgentToolItem,
  type AgentTurnPhase,
  type AgentSubagentStatus,
} from './agentTimeline';
import type { AgentActivityTrace } from './agentActivity';
import { agentTimelineItemKey } from './agentTimelineItemKey';
import {
  AGENT_STANDALONE_ACTIVITIES,
  type AgentStandaloneActivity,
} from './agentStandaloneActivity';
import type { DeviceAgentSignIn } from '@/features/ai-agent/domain/deviceAgents';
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
      kind: 'request';
      key: string;
      requestId: string;
      agentName: string;
      request: AgentUserRequest;
      answers: readonly AgentApprovalAnswer[];
    }>
  | Readonly<{
      kind: 'tool';
      key: string;
      label: string;
      statusLabel: string | null;
      status: AgentToolCardStatus;
      detail: string | null;
      detailSeverity?: AiNoticeSeverity;
      detailNote?: string;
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
  /** Every layer the turn's tools changed, its subagents' included, in first-change order. */
  readonly changedIds?: readonly string[];
}

export interface AgentChatState {
  readonly turns: readonly AgentChatTurnView[];
  readonly artifacts?: readonly AgentArtifactEntry[];
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
  /** Whether the model catalogue is loading, failed or arrived: the picker waits for it. */
  readonly modelCatalogStatus: AgentModelCatalogStatus;
  readonly selectedModelId: string;
  /** The selected model cannot run until the user acts in the picker (P7): send is disabled. */
  readonly modelNeedsAction: boolean;
  /**
   * A turn runs, stops or a message is on its way, so Resume waits. Never the model picker's
   * state: a model can be picked at any time and applies to the next message sent.
   */
  readonly busy: boolean;
  readonly allowedModelIds?: readonly string[];
  readonly running: boolean;
  readonly paused?: boolean;
  readonly connectionLost?: boolean;
  readonly sending: boolean;
  /** A message waits in the running turn's queue and this session takes Send now. */
  readonly canSendNow?: boolean;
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
  /**
   * ArrowUp / ArrowDown recall of a sent prompt. Answers whether it took the key;
   * the caret's line decides whether a recalled prompt may be left.
   */
  recallPrompt?(
    direction: 'backward' | 'forward',
    caret: Readonly<{ onFirstLine: boolean; onLastLine: boolean }>,
  ): boolean;
  addAttachments(
    onAdded?: (attachments: readonly AiAttachmentRef[]) => void,
  ): Promise<void>;
  syncDraftAttachments(attachments: readonly AiAttachmentRef[]): void;
  addPickedFiles(files: readonly PickedFile[]): readonly AiAttachmentRef[];
  attachLink(url: string): void;
  removeAttachment(attachmentId: string): void;
  /** `delivery: 'now'` asks a running turn to take the message in at once. */
  send(text: string, delivery?: 'now'): Promise<boolean>;
  /** Send now: the running turn takes the head of its queue in at once. */
  sendNow?(): void;
  answerRequest?(
    requestId: string,
    answer: AgentUserAnswer,
    attachments?: readonly AiAttachmentRef[],
  ): Promise<'answered' | 'gone'>;
  stop(): void;
  resume?(): void;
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

interface RequestViewContext {
  readonly agentName: string | undefined;
  readonly pendingByToolCallId: ReadonlyMap<string, PendingAgentUserRequest>;
  readonly canWait: boolean;
  readonly cancelRunning: boolean;
  readonly latestAttemptSeq: number | undefined;
}

function requestView(
  item: AgentToolItem,
  key: string,
  request: NonNullable<ReturnType<typeof parseAgentRequestToolName>>,
  context: RequestViewContext | undefined,
): AgentChatItemView {
  const running = item.status === 'running';
  const superseded =
    context?.latestAttemptSeq !== undefined &&
    item.activitySeq !== undefined &&
    item.activitySeq < context.latestAttemptSeq;
  const cancelled = running && (context?.cancelRunning || superseded);
  const pending = context?.pendingByToolCallId.get(item.toolCallId);
  if (
    running &&
    !cancelled &&
    context?.canWait &&
    context.agentName &&
    pending
  ) {
    return {
      kind: 'request',
      key,
      requestId: pending.requestId,
      agentName: context.agentName,
      request: pending.request,
      answers: pending.answers,
    };
  }
  const status = cancelled ? 'failed' : item.status;
  const detail =
    cancelled || item.failureCode === AGENT_REQUEST_FAILURE_CODES.cancelled
      ? AGENT_REQUEST_DETAILS.cancelled
      : item.failureCode === AGENT_REQUEST_FAILURE_CODES.denied
        ? AGENT_REQUEST_DETAILS.denied
        : status === 'completed' && request.allowedForConversation
          ? AGENT_REQUEST_DETAILS.allowedForConversation
          : null;
  return {
    kind: 'tool',
    key,
    label: agentRequestRowLabel(request.kind, item.subject),
    name: item.name,
    status,
    statusLabel: AGENT_TOOL_STATUS_LABELS[status],
    detail,
    changedIds: [],
    lookAssetRefs: [],
    photoAttribution: null,
    subagents: [],
  };
}

/**
 * A failed tool is usually one the agent recovers from on its own, so a live
 * turn keeps it out of view; an ended turn shows it in its archived work.
 */
function itemViews(
  items: readonly AgentTimelineItem[],
  turnId: string,
  prefix: string,
  showFailedTools: boolean,
  fileDeviceId?: string,
  requests?: RequestViewContext,
): readonly AgentChatItemView[] {
  const visibleItems = items.filter(
    (item) =>
      item.kind !== 'tool' ||
      ((showFailedTools ||
        item.status !== 'failed' ||
        item.name === USER_MCP_TOOL_NAME ||
        parseAgentRequestToolName(item.name)) &&
        !HIDDEN_AGENT_CHAT_TOOLS.has(item.name)),
  );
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
      showFailedTools,
      fileDeviceId,
      requests,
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
        const key = `${prefix}${agentTimelineItemKey(item)}`;
        const request = parseAgentRequestToolName(item.name);
        if (request) return [requestView(item, key, request, requests)];
        const signIn =
          item.name === USER_MCP_TOOL_NAME && item.mcp
            ? userMcpSignInNotice(item.mcp.server, item.failureCode)
            : undefined;
        return [
          {
            kind: 'tool',
            key,
            label: agentToolCardLabel({
              ...item,
              hasPreview: item.lookAssetRefs.length > 0,
            }),
            statusLabel: AGENT_TOOL_STATUS_LABELS[item.status],
            status: item.status,
            // User MCP failures can carry a provider result or a sign-in explanation.
            detail: signIn?.detail ?? item.detail ?? null,
            ...(signIn
              ? {
                  detailNote: signIn.detailNote,
                  detailSeverity: 'warning' as const,
                }
              : {}),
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

function changedLayerIds(
  items: readonly AgentChatItemView[],
): readonly string[] {
  const ids = new Set<string>();
  const visit = (scope: readonly AgentChatItemView[]) => {
    for (const item of scope) {
      if (item.kind === 'tool') {
        if (item.status === 'completed')
          for (const id of item.changedIds) ids.add(id);
        visit(item.subagents);
      } else if (item.kind === 'child') visit(item.items);
    }
  };
  visit(items);
  return [...ids];
}

/**
 * An ACP agent's refusal turns its last message into the turn's failure message, so the
 * same words would show as text and as the outcome. The text goes; the outcome keeps them.
 */
function withoutRefusalText(
  turn: AgentTimelineTurn,
): readonly AgentTimelineItem[] {
  const message = turn.failureMessage?.trim();
  if (turn.failureCode !== 'model-refused' || !message) return turn.items;
  const last = turn.items.findLastIndex((item) => item.kind === 'text');
  const item = turn.items[last];
  if (item?.kind !== 'text' || !item.text.trim().startsWith(message))
    return turn.items;
  return turn.items.filter((_, index) => index !== last);
}

function outcome(turn: AgentTimelineTurn): AiNotice | null {
  if (turn.phase === 'failed')
    return agentTurnFailureNotice(
      turn.failureCode ?? 'internal',
      turn.usageLimitResetsAt,
      turn.failureMessage,
    );
  return null;
}

// Each immutable timeline turn owns its cached view through a weak key. A new
// turn object invalidates it; pending text is checked separately on every read.
// Retired turns and their views are released together, without a process cache.
const turnViews = new WeakMap<
  AgentTimelineTurn,
  {
    view: AgentChatTurnView;
    requests: ReadonlyMap<string, PendingAgentUserRequest>;
    agentName: string | undefined;
    cancelRequests: boolean;
  }
>();
const NO_PENDING_REQUESTS: ReadonlyMap<string, PendingAgentUserRequest> =
  new Map();

/** A message shown as sent before the server answered (see `AgentOutgoingMessage`). */
export interface AgentChatOutgoingInput {
  readonly key: string;
  readonly text: string;
  readonly attachmentCount: number;
  /** It joins the live turn it steers instead of starting one. */
  readonly steering: boolean;
  readonly stopped?: boolean;
}

/** Stop pressed on a live turn the server has not ended yet. */
export interface AgentChatStopInput {
  readonly turnId: string;
  readonly phase: 'cancelled' | 'paused';
  readonly atMs: number;
}

// The stopped presentation of a cached turn view, keyed by that view, so the
// chat keeps one object per Stop instead of rebuilding it every read.
const stoppedViews = new WeakMap<
  AgentChatTurnView,
  { stop: AgentChatStopInput; view: AgentChatTurnView }
>();

function presentStopped(
  view: AgentChatTurnView,
  stop: AgentChatStopInput,
): AgentChatTurnView {
  const cached = stoppedViews.get(view);
  if (
    cached &&
    cached.stop.phase === stop.phase &&
    cached.stop.atMs === stop.atMs
  )
    return cached.view;
  const stopped: AgentChatTurnView = {
    ...view,
    pending: false,
    phase: stop.phase,
    timing: view.timing ? { ...view.timing, endedAtMs: stop.atMs } : null,
  };
  stoppedViews.set(view, { stop, view: stopped });
  return stopped;
}

// The signed-out presentation of a cached failed view, so the chat keeps one object per read.
const signedOutViews = new WeakMap<
  AgentChatTurnView,
  { message: string; view: AgentChatTurnView }
>();

/**
 * The latest failed turn reads against the agent's sign-in now; the cached views stay
 * turn-derived, so only that turn's view is replaced, and only for a signed-out agent.
 */
function withLatestFailedOutcome(
  views: readonly AgentChatTurnView[],
  timeline: AgentTimeline,
  agent: Parameters<typeof agentTurnOutcomeNotice>[0]['agent'],
): readonly AgentChatTurnView[] {
  if (agent?.signIn !== 'signed-out') return views;
  // Only a turn the conversation ended on can be the one a sign-out rejected: a later
  // turn that ran means the sign-in held after it. The log does not record the turn's model.
  const lastTurnId = timeline.turns.at(-1)?.turnId;
  const index = views.findLastIndex((view) => view.phase === 'failed');
  const view = views[index];
  if (view?.turnId !== lastTurnId) return views;
  const turn = timeline.turns.find(
    (candidate) => candidate.turnId === view?.turnId,
  );
  if (!view || turn?.phase !== 'failed') return views;
  const notice = agentTurnOutcomeNotice({
    code: turn.failureCode ?? 'internal',
    ...(turn.usageLimitResetsAt === undefined
      ? {}
      : { usageLimitResetsAt: turn.usageLimitResetsAt }),
    ...(turn.failureMessage === undefined
      ? {}
      : { failureMessage: turn.failureMessage }),
    latestFailed: true,
    agent,
  });
  if (notice.id === view.outcome?.id) return views;
  const cached = signedOutViews.get(view);
  const replaced =
    cached?.message === notice.message
      ? cached.view
      : { ...view, outcome: notice };
  signedOutViews.set(view, { message: notice.message, view: replaced });
  return views.map((candidate, at) => (at === index ? replaced : candidate));
}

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
    pendingRequests?: readonly PendingAgentUserRequest[];
    outgoing?: AgentChatOutgoingInput;
    stopped?: AgentChatStopInput;
    /** The conversation's device agent as it is now; absent for a hosted model. */
    sessionAgent?: Readonly<{
      signIn: DeviceAgentSignIn;
      displayName?: string;
    }>;
  }>,
): readonly AgentChatTurnView[] {
  const pendingTurns = new Map(
    input.pending.map((turn) => [turn.turnId, turn]),
  );
  const requestsByTurn = new Map<
    string,
    Map<string, PendingAgentUserRequest>
  >();
  for (const request of input.pendingRequests ?? []) {
    const requests = requestsByTurn.get(request.turnId) ?? new Map();
    requests.set(request.toolCallId, request);
    requestsByTurn.set(request.turnId, requests);
  }
  const logged = input.timeline.turns.map((turn): AgentChatTurnView => {
    const userText =
      turn.userText ?? pendingTurns.get(turn.turnId)?.text ?? null;
    const pending =
      turn.userText === null ? pendingTurns.get(turn.turnId) : undefined;
    const fileMentions = pending?.fileMentions ?? turn.fileMentions;
    const localFiles = pending?.localFiles ?? turn.localFiles;
    const cached = turnViews.get(turn);
    const terminal = isTerminalPhase(turn.phase);
    const cancelRequests =
      terminal ||
      turn.phase === 'paused' ||
      input.stopped?.turnId === turn.turnId;
    const pendingRequests =
      turn.phase === 'running' && !cancelRequests
        ? (requestsByTurn.get(turn.turnId) ?? NO_PENDING_REQUESTS)
        : NO_PENDING_REQUESTS;
    const agentName = pendingRequests.size
      ? input.sessionAgent?.displayName
      : undefined;
    const attachmentCount =
      turn.userText === null
        ? (pendingTurns.get(turn.turnId)?.attachmentIds?.length ??
          turn.attachmentIds.length)
        : turn.attachmentIds.length;
    if (
      cached &&
      cached.view.userText === userText &&
      cached.view.attachmentCount === attachmentCount &&
      cached.view.fileMentions === fileMentions &&
      cached.view.localFiles === localFiles &&
      cached.cancelRequests === cancelRequests &&
      cached.agentName === agentName &&
      cached.requests.size === pendingRequests.size &&
      [...pendingRequests].every(
        ([toolCallId, request]) => cached.requests.get(toolCallId) === request,
      )
    )
      return cached.view;
    const stoppedAtMs = turn.pausedAtMs ?? turn.endedAtMs;
    const items = itemViews(
      withoutRefusalText(turn),
      turn.turnId,
      '',
      terminal,
      turn.fileDeviceId,
      {
        canWait: turn.phase === 'running',
        cancelRunning: cancelRequests,
        latestAttemptSeq: turn.latestAttemptSeq,
        pendingByToolCallId: pendingRequests,
        agentName,
      },
    );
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
        (turn.phase === 'running' || stoppedAtMs !== null)
          ? {
              // Offset the clock by time already spent paused, including on replay.
              startedAtMs: turn.startedAtMs + (turn.pausedDurationMs ?? 0),
              endedAtMs: stoppedAtMs,
            }
          : null,
      items,
      ...(turn.pendingMessages?.length
        ? {
            pendingMessages: itemViews(
              turn.pendingMessages,
              turn.turnId,
              '',
              false,
              turn.fileDeviceId,
            ),
          }
        : {}),
      ...(turn.activity ? { activity: turn.activity } : {}),
      outcome: outcome(turn),
      changedIds: changedLayerIds(items),
    };
    turnViews.set(turn, {
      view,
      requests: pendingRequests,
      agentName,
      cancelRequests,
    });
    return view;
  });
  const known = new Set(input.timeline.turns.map((turn) => turn.turnId));
  const waiting = input.pending
    .filter((turn) => !known.has(turn.turnId))
    .map((turn): AgentChatTurnView => ({
      turnId: turn.turnId,
      userText: turn.text,
      attachmentCount: turn.attachmentIds?.length ?? 0,
      ...(turn.fileMentions?.length ? { fileMentions: turn.fileMentions } : {}),
      ...(turn.localFiles?.length ? { localFiles: turn.localFiles } : {}),
      pending: true,
      phase: 'queued',
      timing: null,
      items: [],
      outcome: null,
    }));
  const settled = [...logged, ...waiting].map((view) =>
    input.stopped &&
    view.turnId === input.stopped.turnId &&
    (view.phase === 'running' || view.phase === 'queued')
      ? presentStopped(view, input.stopped)
      : view,
  );
  const turns = withLatestFailedOutcome(
    settled,
    input.timeline,
    input.sessionAgent,
  );
  const outgoing = input.outgoing;
  if (!outgoing) return turns;
  const message: AgentChatItemView = {
    kind: 'user-message',
    key: outgoing.key,
    text: outgoing.text,
    attachmentCount: outgoing.attachmentCount,
  };
  const live = turns.at(-1);
  if (outgoing.steering && live)
    return [
      ...turns.slice(0, -1),
      {
        ...live,
        pendingMessages: [...(live.pendingMessages ?? []), message],
      },
    ];
  return [
    ...turns,
    {
      turnId: outgoing.key,
      userText: outgoing.text,
      attachmentCount: outgoing.attachmentCount,
      pending: !outgoing.stopped,
      phase: outgoing.stopped ? 'cancelled' : 'queued',
      timing: null,
      items: [],
      outcome: null,
    },
  ];
}
