import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Square } from '@repo/ui-kit/icons';
import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';
import { RIGHT_PANEL_MODULE_RADIUS } from '@/shared/app-shell';

export function AiAgentActivityCard({
  activity,
  onOpenAgent,
  canStopAgent,
  onStopAgent,
}: Readonly<{
  activity: AiChatAgentActivity;
  onOpenAgent?(agentId: string): void;
  canStopAgent?(agentId: string): boolean;
  onStopAgent?(agentId: string): void;
}>) {
  const workingCount = activity.agents.filter(
    (agent) => agent.status === 'working',
  ).length;
  const stopped = activity.agents.some((agent) => agent.status === 'stopped');
  const label = stopped
    ? 'Flow stopped'
    : workingCount === 0
      ? 'All subagents finished'
      : `${workingCount} subagent${workingCount === 1 ? '' : 's'} working`;

  return (
    <section
      aria-label={label}
      role='status'
      className='flex flex-col gap-1.5 whitespace-normal'
    >
      <span className='text-section-label font-normal leading-[1.3] text-app-label-muted'>
        {label}
      </span>
      <ul className='m-0 flex list-none flex-col gap-1.5 p-0'>
        {activity.agents.map((agent) => (
          <li key={agent.id} className='min-w-0'>
            <FloatingContainer
              radius={RIGHT_PANEL_MODULE_RADIUS}
              className={`flex min-w-0 items-center justify-between gap-3 px-3 ${
                agent.detail ? 'min-h-9 py-1.5' : 'h-9'
              }`}
            >
              {onOpenAgent ? (
                <button
                  type='button'
                  aria-label={`Open ${agent.label}`}
                  className='flex min-w-0 flex-1 flex-col items-start text-left'
                  onClick={() => onOpenAgent(agent.id)}
                >
                  <span className='block w-full truncate text-label text-foreground'>
                    {agent.label}
                  </span>
                  {agent.detail ? (
                    <span
                      className='block w-full truncate text-caption text-app-label-muted'
                      title={agent.detail}
                    >
                      {agent.detail}
                    </span>
                  ) : null}
                </button>
              ) : (
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span className='block w-full truncate text-label text-foreground'>
                    {agent.label}
                  </span>
                  {agent.detail ? (
                    <span
                      className='block w-full truncate text-caption text-app-label-muted'
                      title={agent.detail}
                    >
                      {agent.detail}
                    </span>
                  ) : null}
                </span>
              )}
              <span className='flex shrink-0 items-center gap-2'>
                <span className='text-caption text-app-label-muted'>
                  {agent.status === 'working'
                    ? 'Working'
                    : agent.status === 'stopped'
                      ? 'Stopped'
                      : 'Done'}
                </span>
                {onStopAgent && canStopAgent?.(agent.id) ? (
                  <button
                    type='button'
                    aria-label={`Stop ${agent.label}`}
                    className='flex h-6 w-6 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:bg-app-control-hover hover:text-foreground'
                    onClick={() => onStopAgent(agent.id)}
                  >
                    <Square aria-hidden='true' size={10} fill='currentColor' />
                  </button>
                ) : null}
              </span>
            </FloatingContainer>
          </li>
        ))}
      </ul>
    </section>
  );
}
