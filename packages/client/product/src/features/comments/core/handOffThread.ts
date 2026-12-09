import type {
  CommentHandoffStatus,
  CommentThread,
  WorkspaceDoc,
} from '@repo/workspace';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import {
  awaitAgentTask,
  startAgentTask,
  type AgentTaskEnd,
} from '@/features/agent/application/agentTask';
import { observeFeature } from '@/features/product-analytics/core/observe';

export const HANDOFF_RUNNING_BODY = 'Working on it…';
export const HANDOFF_DONE_BODY = 'Done.';

export type HandOffResult =
  | {
      readonly kind: 'started';
      readonly sessionId: string;
      /** Settles once the thread's agent message says how the turn ended. */
      readonly finished: Promise<void>;
    }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * The agent task's first message: an instruction, then the thread itself as
 * JSON, so whatever people wrote stays data rather than instructions.
 */
export function handOffMessage(thread: CommentThread): string {
  const instruction =
    thread.anchor.kind === 'node'
      ? 'Address this comment on the selected element.'
      : `Address this comment at page point (${Math.round(thread.anchor.x)}, ${Math.round(thread.anchor.y)}).`;
  const messages = thread.messages
    .filter((message) => !message.deleted && !message.handoff)
    .map((message) => ({
      author: message.author.kind === 'agent' ? 'Crystal' : message.author.name,
      text: message.body,
    }));
  return `${instruction}\n\n${JSON.stringify(messages)}`;
}

/**
 * Hand a thread to the agent: start a new agent task about it and, once it
 * started, record an agent message carrying the turn, so every collaborator
 * sees the hand-off even if this tab closes. The message is updated when this
 * client sees the turn end; nothing is recorded when the task cannot start.
 */
export async function handOffThread(
  service: AgentSessionService,
  doc: WorkspaceDoc,
  threadId: string,
  options: { waitForReady?(documentId: string): Promise<void> } = {},
): Promise<HandOffResult> {
  const thread = doc.comments.getThread(threadId);
  if (!thread) return { kind: 'failed', message: 'This comment was deleted.' };
  const started = await startAgentTask(
    service,
    {
      documentId: doc.id,
      pageId: thread.anchor.pageId,
      selectedIds: thread.anchor.kind === 'node' ? [thread.anchor.nodeId] : [],
      text: handOffMessage(thread),
    },
    options,
  );
  if (started.kind === 'failed') return started;
  let messageId: string;
  try {
    messageId = doc.comments.reply(threadId, {
      body: HANDOFF_RUNNING_BODY,
      author: { kind: 'agent' },
      handoff: {
        sessionId: started.sessionId,
        turnId: started.turnId,
        status: 'running',
      },
    });
  } catch {
    // The thread went away, or this view lost edit rights, after the task
    // started: the task runs on and the chat still shows it.
    return {
      kind: 'started',
      sessionId: started.sessionId,
      finished: Promise.resolve(),
    };
  }
  observeFeature('comments.agent');
  const finished = awaitAgentTask(service, started).then((end) => {
    const [status, body] = handOffEnd(end);
    try {
      doc.comments.setHandoffStatus(threadId, messageId, status, body);
    } catch {
      // The thread or message was deleted meanwhile.
    }
  });
  return { kind: 'started', sessionId: started.sessionId, finished };
}

function handOffEnd(end: AgentTaskEnd): [CommentHandoffStatus, string] {
  switch (end.kind) {
    case 'completed':
      return ['completed', HANDOFF_DONE_BODY];
    case 'cancelled':
      return ['cancelled', end.message];
    case 'failed':
      return ['failed', end.message];
  }
}
