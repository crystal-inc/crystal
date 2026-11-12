import type { AgentSessionModelOption } from '@repo/api-contracts';
import {
  AGENT_TURN_CANCELLED_NOTICE,
  agentFailureMessage,
  agentTurnFailureNotice,
  GENERIC_DELIVERY_FAILURE,
} from '@/features/ai-agent/domain/aiNotices';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '@/features/agent/application/startAgentChat';
import { waitForAgentTurnEnd } from '@/features/agent/application/waitForAgentTurnEnd';

export interface BehaviorRewriteRequest {
  readonly documentId: string;
  readonly pageId: string | null;
  readonly nodeId: string;
  readonly entryId: string;
  /** The new plain-language intent the entry must implement. */
  readonly description: string;
}

/** How a rewrite ended: the agent's turn completed, or why it did not. */
export type BehaviorRewriteOutcome =
  | { readonly kind: 'completed' }
  | { readonly kind: 'failed'; readonly message: string };

export const NO_AGENT_MODEL_MESSAGE = 'No agent model is available right now.';
export const AGENT_STREAM_LOST_MESSAGE =
  'Lost the connection to the agent. Check the AI panel for the result.';

/**
 * The first message of the rewrite task. It names the layer and the entry by
 * id, so the agent edits exactly that entry, and carries the description
 * verbatim (JSON-quoted, so any text the user typed stays data).
 */
export function behaviorRewriteMessage(
  request: Pick<BehaviorRewriteRequest, 'nodeId' | 'entryId' | 'description'>,
): string {
  return [
    `Rewrite one behavior entry on node "${request.nodeId}".`,
    `Entry id: "${request.entryId}". Keep this id and its enabled flag unchanged, and do not change any other behavior entry or any other node.`,
    `Set the entry's description to exactly this text: ${JSON.stringify(request.description)}`,
    "Then update the entry's code (css / js / html), params and title so they implement that description.",
  ].join('\n');
}

/**
 * The model the rewrite runs on: the one the user last chose for this
 * document (its newest session's model) while it is still available, else the
 * first available model — what a new chat in the AI panel starts with.
 */
export async function chooseBehaviorRewriteModel(
  service: Pick<AgentSessionService, 'listModels' | 'listSessions'>,
  documentId: string,
): Promise<AgentSessionModelOption | null> {
  const [catalog, sessions] = await Promise.all([
    service.listModels(documentId),
    service.listSessions(documentId).catch(() => []),
  ]);
  const available = modelPickerChoices(catalog.models);
  const lastUsed = sessions[0]?.model.id;
  return (
    available.find((model) => model.id === lastUsed) ?? available[0] ?? null
  );
}

/**
 * Start a NEW agent task that rewrites one behavior entry to match a new
 * description, and resolve when that turn ends. The agent writes the document
 * itself through its own commands; nothing is written here. The launch is
 * captured before the first await, so a document switch cannot redirect it.
 */
export async function rewriteBehaviorEntry(
  service: AgentSessionService,
  request: BehaviorRewriteRequest,
  options: { waitForReady?(documentId: string): Promise<void> } = {},
): Promise<BehaviorRewriteOutcome> {
  let started: { sessionId: string; turnId: string };
  try {
    const launch = captureAgentChatLaunch(service, request.documentId);
    await options.waitForReady?.(request.documentId);
    const model = await chooseBehaviorRewriteModel(service, request.documentId);
    if (!model) return { kind: 'failed', message: NO_AGENT_MODEL_MESSAGE };
    started = await startAgentChat(
      service,
      {
        documentId: request.documentId,
        model,
        text: behaviorRewriteMessage(request),
        editorContext: {
          pageId: request.pageId,
          selectedIds: [request.nodeId],
        },
      },
      launch,
    );
  } catch (error) {
    return {
      kind: 'failed',
      message: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE),
    };
  }
  const end = await waitForAgentTurnEnd(
    service.timelines,
    started.sessionId,
    started.turnId,
  );
  if (end.kind === 'stream-closed')
    return { kind: 'failed', message: AGENT_STREAM_LOST_MESSAGE };
  switch (end.turn.phase) {
    case 'failed':
      return {
        kind: 'failed',
        message: agentTurnFailureNotice(end.turn.failureCode ?? 'internal', end.turn.usageLimitResetsAt, end.turn.failureMessage)
          .message,
      };
    case 'cancelled':
      return { kind: 'failed', message: AGENT_TURN_CANCELLED_NOTICE.message };
    default:
      return { kind: 'completed' };
  }
}
