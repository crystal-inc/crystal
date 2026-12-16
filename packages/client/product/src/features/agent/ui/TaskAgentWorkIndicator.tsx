import type { WorkspaceDoc } from '@repo/workspace';
import { Pause } from '@repo/ui-kit/icons';
import { useAgentCanvasRuns } from '../hooks/useAgentCanvasRuns';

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
  if (running || runs.some((run) => run.taskSessionId === sessionId))
    return (
      <svg
        width={14}
        height={14}
        viewBox='0 0 16 16'
        stroke='currentColor'
        strokeLinecap='round'
        data-ai-flow-task-status
        data-ai-flow-task-loading
        aria-hidden='true'
        className='ml-auto shrink-0 motion-safe:animate-spin'
      >
        <path d='M8 2v2 M14 8h-2 M12.24 12.24l-1.41-1.41 M8 14v-2 M3.76 12.24l1.41-1.41 M2 8h2 M3.76 3.76l1.41 1.41' />
      </svg>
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
