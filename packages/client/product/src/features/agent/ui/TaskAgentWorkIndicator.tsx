import type { WorkspaceDoc } from '@repo/workspace';
import type { AgentFileStatus } from '../domain/agentFileStatus';
import { hasSessionRun, useAgentCanvasRuns } from '../hooks/useAgentCanvasRuns';
import { AgentStatusMark } from './AgentStatusMark';

/** A chat's status in its row. The canvas knows of new work before the list of chats does. */
export function TaskAgentWorkIndicator({
  document,
  sessionId,
  running,
  status = null,
}: {
  document: WorkspaceDoc;
  sessionId: string;
  /** The list has its last turn under way, whatever that turn's status says. */
  running: boolean;
  status?: AgentFileStatus | null;
}) {
  const runs = useAgentCanvasRuns(document);
  const shown = !running && hasSessionRun(runs, sessionId) ? 'working' : status;
  if (!shown) return null;
  return (
    <AgentStatusMark
      status={shown}
      data-ai-flow-task-status
      {...(shown === 'working' ? { 'data-ai-flow-task-loading': true } : {})}
      className='ml-auto'
    />
  );
}
