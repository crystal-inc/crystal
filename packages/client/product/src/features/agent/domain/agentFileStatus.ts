import type { AgentTurnStatus } from '@repo/api-contracts';

/** What the agent is up to in a chat or a file, as every list of them says it. */
export type AgentFileStatus =
  'needs-you' | 'failed' | 'working' | 'paused' | 'done';

/** The most pressing first: a file shows the first of these any of its chats has. */
export const AGENT_FILE_STATUSES = [
  'needs-you',
  'failed',
  'working',
  'paused',
  'done',
] as const satisfies readonly AgentFileStatus[];

export const AGENT_FILE_STATUS_LABELS: Readonly<
  Record<AgentFileStatus, string>
> = {
  'needs-you': 'Needs you',
  failed: 'Failed',
  working: 'Working',
  paused: 'Paused',
  done: 'Done',
};

/** What a chat has to say beyond its last turn. */
export interface AgentChatNews {
  /** The agent waits there for an answer. */
  readonly asks?: boolean;
  /** Its last turn ended out of the person's sight. */
  readonly endUnseen?: boolean;
}

/**
 * One chat's status. An end is news: it calls the person in, and is gone once seen. A question,
 * work under way and work that is paused stand for as long as they are true.
 */
export function agentChatStatus(
  turn: AgentTurnStatus | null,
  { asks = false, endUnseen = false }: AgentChatNews = {},
): AgentFileStatus | null {
  switch (turn) {
    case 'queued':
    case 'running':
      return asks ? 'needs-you' : 'working';
    case 'paused':
      return 'paused';
    case 'completed':
      return endUnseen ? 'done' : null;
    case 'failed':
      return endUnseen ? 'failed' : null;
    default:
      return null;
  }
}

export function agentFileStatus(
  chats: Iterable<AgentFileStatus | null>,
): AgentFileStatus | null {
  const present = new Set(chats);
  return AGENT_FILE_STATUSES.find((status) => present.has(status)) ?? null;
}
