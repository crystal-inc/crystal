import type { WorkspaceDoc } from '@repo/workspace';
import { Pause } from '@repo/ui-kit/icons';
import { hasSessionRun, useAgentCanvasRuns } from '../hooks/useAgentCanvasRuns';
import { AgentWorkMark } from './AgentWorkMark';

/** Shown for a task whose last turn was stopped and waits to be resumed. */
export const AGENT_TASK_PAUSED_LABEL = 'Paused';

export function TaskAgentWorkIndicator({
  document,
  sessionId,
  running,
  paused = false,
}: {
  document: WorkspaceDoc;
  sessionId: string;
  running: boolean;
  paused?: boolean;
}) {
  const runs = useAgentCanvasRuns(document);
  if (running || hasSessionRun(runs, sessionId))
    return (
      <AgentWorkMark
        data-ai-flow-task-status
        data-ai-flow-task-loading
        className='ml-auto'
      />
    );
  if (!paused) return null;
  return (
    <span
      data-ai-flow-task-status
      title={AGENT_TASK_PAUSED_LABEL}
      className='ml-auto flex shrink-0 items-center text-[var(--dashboard-text-tertiary)]'
    >
      <Pause aria-hidden='true' size={14} strokeWidth={1.7} />
      <span className='sr-only'>{AGENT_TASK_PAUSED_LABEL}</span>
    </span>
  );
}
