import type { AgentSessionModelOption } from '@repo/api-contracts';
import {
  AGENT_TURN_CANCELLED_NOTICE,
  agentFailureMessage,
  agentTurnFailureNotice,
  GENERIC_DELIVERY_FAILURE,
} from '@/features/ai-agent/domain/aiNotices';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import type { AgentSessionService } from './agentSessionService';
import { captureAgentChatLaunch, startAgentChat } from './startAgentChat';
import { waitForAgentTurnEnd } from './waitForAgentTurnEnd';

export const NO_AGENT_MODEL_MESSAGE = 'No agent model is available right now.';
export const AGENT_STREAM_LOST_MESSAGE =
  'Lost the connection to the agent. Check the AI panel for the result.';

/** One agent task: a new chat whose first message is `text`, about `selectedIds` on `pageId`. */
export interface AgentTaskRequest {
  readonly documentId: string;
  readonly pageId: string | null;
  readonly selectedIds: readonly string[];
  readonly text: string;
}

export interface StartedAgentTask {
  readonly sessionId: string;
  readonly turnId: string;
}

export type AgentTaskStart =
  | ({ readonly kind: 'started' } & StartedAgentTask)
  | { readonly kind: 'failed'; readonly message: string };

export type AgentTaskEnd =
  | { readonly kind: 'completed' }
  | { readonly kind: 'cancelled'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * The model a task runs on: the one the user last chose for this document (its
 * newest session's model) while it remains a picker choice, else the first
 * available choice — what a new chat in the AI panel starts with.
 */
export async function chooseAgentTaskModel(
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
 * Start a NEW agent task in its own chat. The agent writes the document itself
 * through its own commands; nothing is written here. The launch is captured
 * before the first await, so a document switch cannot redirect it.
 */
export async function startAgentTask(
  service: AgentSessionService,
  request: AgentTaskRequest,
  options: { waitForReady?(documentId: string): Promise<void> } = {},
): Promise<AgentTaskStart> {
  try {
    const launch = captureAgentChatLaunch(service, request.documentId);
    await options.waitForReady?.(request.documentId);
    const model = await chooseAgentTaskModel(service, request.documentId);
    if (!model) return { kind: 'failed', message: NO_AGENT_MODEL_MESSAGE };
    const started = await startAgentChat(
      service,
      {
        documentId: request.documentId,
        model,
        text: request.text,
        editorContext: {
          pageId: request.pageId,
          selectedIds: [...request.selectedIds],
        },
      },
      launch,
    );
    return { kind: 'started', ...started };
  } catch (error) {
    return {
      kind: 'failed',
      message: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE),
    };
  }
}

/** Resolve once a started task's turn ends, with a readable reason when it did not complete. */
export async function awaitAgentTask(
  service: Pick<AgentSessionService, 'timelines'>,
  started: StartedAgentTask,
): Promise<AgentTaskEnd> {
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
        message: agentTurnFailureNotice(
          end.turn.failureCode ?? 'internal',
          end.turn.usageLimitResetsAt,
          end.turn.failureMessage,
        ).message,
      };
    case 'cancelled':
      return {
        kind: 'cancelled',
        message: AGENT_TURN_CANCELLED_NOTICE.message,
      };
    default:
      return { kind: 'completed' };
  }
}
