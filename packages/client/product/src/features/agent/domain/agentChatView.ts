import type { AgentAvailabilityDiagnostic, AgentSessionModelOption } from '@repo/api-contracts';
import type { PickedFile } from '@/platform';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  AGENT_CRITIC_CRITERION_LABELS,
  AGENT_TOOL_STATUS_LABELS,
  AGENT_SUBAGENT_STATUS_LABELS,
  AGENT_TURN_CANCELLED_NOTICE,
  agentChildCardLabel,
  agentReviewLintLine,
  agentReviewScoreLine,
  agentSessionNotice,
  agentToolCardDetail,
  agentToolCardLabel,
  agentTurnFailureNotice,
  agentServerUndoNotice,
  type AgentToolCardStatus,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import type { AgentReview, AgentTimeline, AgentTimelineItem, AgentTimelineTurn, AgentTurnPhase } from './agentTimeline';

export type AgentChatItemView =
  | Readonly<{ kind: 'text'; key: string; text: string; streaming: boolean }>
  | Readonly<{
      kind: 'tool';
      key: string;
      label: string;
      statusLabel: string | null;
      status: AgentToolCardStatus;
      detail: string | null;
      changedIds: readonly string[];
      lookAssetRefs: readonly string[];
      name: string;
      photoAttribution: Readonly<{ credit: string; pageUrl: string }> | null;
      photoAttributions?: readonly Readonly<{ credit: string; pageUrl: string }>[];
      subagents: readonly Extract<AgentChatItemView, { kind: 'child' }>[];
    }>
  | Readonly<{ kind: 'notice'; key: string; notice: AiNotice }>
  | Readonly<{ kind: 'child'; key: string; label: string; statusLabel: string | null; done: boolean; childSessionId: string; frameId: string | null; brief: string | null; scoreLabel: string | null; items: readonly AgentChatItemView[] }>;

export interface AgentReviewView {
  readonly lines: readonly string[];
  readonly scores: readonly Readonly<{ label: string; score: number }>[];
  readonly fixes: readonly Readonly<{ target: string; fix: string }>[];
}

export interface AgentChatTurnView {
  readonly turnId: string;
  readonly userText: string | null;
  readonly attachmentCount: number;
  readonly pending: boolean;
  readonly phase: AgentTurnPhase;
  readonly timing: Readonly<{ startedAtMs: number; endedAtMs: number | null }> | null;
  readonly items: readonly AgentChatItemView[];
  readonly review: AgentReviewView | null;
  readonly outcome: AiNotice | null;
}

export interface AgentChatState {
  readonly turns: readonly AgentChatTurnView[];
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
  readonly selectedModelId: string;
  readonly modelLocked: boolean;
  readonly running: boolean;
  readonly sending: boolean;
  readonly draft: string;
  readonly attachments: readonly AiAttachmentRef[];
  readonly notices: readonly AiNotice[];
  readonly title: string | null;
}
export interface AgentChatActions {
  setDraft(text: string): void;
  addAttachments(): Promise<void>;
  addPickedFiles(files: readonly PickedFile[]): void;
  attachLink(url: string): void;
  removeAttachment(attachmentId: string): void;
  send(text: string): Promise<boolean>;
  stop(): void;
  undoTurn(turnId: string): Promise<void>;
  retryTurn(turnId: string): Promise<boolean>;
  selectModel(modelId: string): void;
  selectLayers(ids: readonly string[]): void;
  zoomToFrame(frameId: string): void;
  reloadModels(): void;
  dismissNotice(): void;
}
export interface AgentChatMeta {
  readonly sessionId: string | null;
  readonly undoableTurnIds: ReadonlySet<string>;
  readonly retryableTurnId: string | null;
}
export interface AgentChatValue {
  readonly state: AgentChatState;
  readonly actions: AgentChatActions;
  readonly meta: AgentChatMeta;
}

function itemViews(items: readonly AgentTimelineItem[], turnId: string, prefix: string): readonly AgentChatItemView[] {
  const childPositions = new Map(items.filter((item) => item.kind === 'child').map((item, index) => [item.childSessionId, index]));
  const attached = new Map<string, Extract<AgentTimelineItem, { kind: 'child' }>[]>();
  for (const item of items) {
    if (item.kind !== 'child' || item.toolCallId === null || !items.some((candidate) => candidate.kind === 'tool' && candidate.toolCallId === item.toolCallId)) continue;
    const list = attached.get(item.toolCallId) ?? [];
    list.push(item);
    attached.set(item.toolCallId, list);
  }
  const childView = (item: Extract<AgentTimelineItem, { kind: 'child' }>): Extract<AgentChatItemView, { kind: 'child' }> => ({
    kind: 'child',
    key: `${prefix}child:${item.childSessionId}`,
    label: item.name ?? agentChildCardLabel(item.index ?? childPositions.get(item.childSessionId) ?? 0),
    statusLabel: AGENT_SUBAGENT_STATUS_LABELS[item.status],
    done: item.done,
    childSessionId: item.childSessionId,
    frameId: item.frameId,
    brief: item.brief,
    scoreLabel: item.overall === null ? null : agentReviewScoreLine(item.overall),
    items: itemViews(item.items, turnId, `${prefix}${item.childSessionId}/`),
  });
  return items.flatMap((item): AgentChatItemView[] => {
    switch (item.kind) {
      case 'text':
        return [{ kind: 'text', key: `${prefix}text:${item.step}`, text: item.text, streaming: !item.final }];
      case 'tool':
        return [{
          kind: 'tool',
          key: `${prefix}tool:${item.toolCallId}`,
          label: agentToolCardLabel(item),
          statusLabel: AGENT_TOOL_STATUS_LABELS[item.status],
          status: item.status,
          detail: agentToolCardDetail(item),
          changedIds: item.changedIds,
          lookAssetRefs: item.lookAssetRefs,
          name: item.name,
          photoAttribution: item.photoAttribution,
          ...(item.photoAttributions.length ? { photoAttributions: item.photoAttributions } : {}),
          subagents: (attached.get(item.toolCallId) ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(childView),
        }];
      case 'notice':
        return [{ kind: 'notice', key: `${prefix}notice:${item.seq}`, notice: agentSessionNotice(item.code, item.severity, `${turnId}:${item.seq}`) }];
      case 'child': {
        return item.toolCallId !== null && attached.get(item.toolCallId)?.includes(item) ? [] : [childView(item)];
      }
    }
  });
}

function reviewView(review: AgentReview): AgentReviewView | null {
  if (review.lint.length === 0 && review.critiques.length === 0) return null;
  const last = review.critiques.at(-1);
  return {
    lines: [...review.lint.map(agentReviewLintLine), ...review.critiques.map((critique) => agentReviewScoreLine(critique.overall))],
    scores: last
      ? Object.keys(AGENT_CRITIC_CRITERION_LABELS).flatMap((criterion) =>
          last.scores[criterion] === undefined ? [] : [{ label: AGENT_CRITIC_CRITERION_LABELS[criterion]!, score: last.scores[criterion]! }],
        )
      : [],
    fixes: last?.fixes ?? [],
  };
}

function outcome(turn: AgentTimelineTurn): AiNotice | null {
  if (turn.undone) return agentServerUndoNotice(turn.undone);
  if (turn.phase === 'failed') return agentTurnFailureNotice(turn.failureCode ?? 'internal');
  if (turn.phase === 'cancelled') return AGENT_TURN_CANCELLED_NOTICE;
  return null;
}

/** The timeline in the words the chat shows; messages accepted but not yet logged come last. */
export function buildAgentChatView(
  input: Readonly<{ timeline: AgentTimeline; pending: readonly Readonly<{ turnId: string; text: string }>[] }>,
): readonly AgentChatTurnView[] {
  const pendingText = new Map(input.pending.map((turn) => [turn.turnId, turn.text]));
  const logged = input.timeline.turns.map(
    (turn): AgentChatTurnView => ({
      turnId: turn.turnId,
      userText: turn.userText ?? pendingText.get(turn.turnId) ?? null,
      attachmentCount: turn.attachmentIds.length,
      pending: false,
      phase: turn.phase,
      timing: turn.startedAtMs !== null && (turn.phase === 'running' || turn.endedAtMs !== null)
        ? { startedAtMs: turn.startedAtMs, endedAtMs: turn.endedAtMs }
        : null,
      items: itemViews(turn.items, turn.turnId, ''),
      review: reviewView(turn.review),
      outcome: outcome(turn),
    }),
  );
  const known = new Set(input.timeline.turns.map((turn) => turn.turnId));
  const waiting = input.pending
    .filter((turn) => !known.has(turn.turnId))
    .map((turn): AgentChatTurnView => ({ turnId: turn.turnId, userText: turn.text, attachmentCount: 0, pending: true, phase: 'queued', timing: null, items: [], review: null, outcome: null }));
  return [...logged, ...waiting];
}
