import type { WorkspaceDoc } from '@repo/workspace';
import { useAgentCanvasRuns } from '../hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from './AgentWorkIndicator';

export function TaskAgentWorkIndicator({
  document,
  sessionId,
  running,
}: {
  document: WorkspaceDoc;
  sessionId: string;
  running: boolean;
}) {
  const runs = useAgentCanvasRuns(document);
  if (!running && !runs.some((run) => run.taskSessionId === sessionId))
    return null;
  return (
    <AgentWorkIndicator
      size='small'
      data-ai-flow-task-status
      data-ai-flow-task-loading
      aria-hidden='true'
      className='ml-auto'
    />
  );
}
