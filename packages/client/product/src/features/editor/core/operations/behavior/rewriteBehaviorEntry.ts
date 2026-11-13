import type { AgentSessionModelOption } from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import {
  awaitAgentTask,
  chooseAgentTaskModel,
  startAgentTask,
} from '@/features/agent/application/agentTask';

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

/** The model the rewrite runs on — see `chooseAgentTaskModel`. */
export function chooseBehaviorRewriteModel(
  service: Pick<AgentSessionService, 'listModels' | 'listSessions'>,
  documentId: string,
): Promise<AgentSessionModelOption | null> {
  return chooseAgentTaskModel(service, documentId);
}

/**
 * Start a NEW agent task that rewrites one behavior entry to match a new
 * description, and resolve when that turn ends. The agent writes the document
 * itself through its own commands; nothing is written here.
 */
export async function rewriteBehaviorEntry(
  service: AgentSessionService,
  request: BehaviorRewriteRequest,
  options: { waitForReady?(documentId: string): Promise<void> } = {},
): Promise<BehaviorRewriteOutcome> {
  const started = await startAgentTask(
    service,
    {
      documentId: request.documentId,
      pageId: request.pageId,
      selectedIds: [request.nodeId],
      text: behaviorRewriteMessage(request),
    },
    options,
  );
  if (started.kind === 'failed') return started;
  const end = await awaitAgentTask(service, started);
  return end.kind === 'completed'
    ? end
    : { kind: 'failed', message: end.message };
}
