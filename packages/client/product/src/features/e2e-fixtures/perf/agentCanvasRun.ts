import type { AgentSessionEventPayload } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';

/** The same live event and receipt join as an acquired editor session. */
export function startPerfAgentRun(
  agent: AgentSessionService,
  doc: WorkspaceDoc,
  pageId: string,
  frames: readonly string[],
) {
  const lease = agent.canvas.acquire(doc);
  const sessionId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  let seq = 0;
  lease.store.notePending(sessionId, turnId, frames, pageId, {
    frameWork: true,
  });
  lease.store.ready(sessionId);
  const send = (payload: AgentSessionEventPayload) =>
    lease.store.receive(
      sessionId,
      {
        seq: ++seq,
        turnId,
        sessionPath: [],
        createdAt: new Date().toISOString(),
        payload,
      },
      'live',
    );
  return {
    turnId,
    send,
    finish() {
      send({ kind: 'turn.completed' });
      lease.store.disconnected(sessionId);
      lease.release();
    },
  };
}
