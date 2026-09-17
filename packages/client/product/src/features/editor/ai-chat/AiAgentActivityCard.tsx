import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';

export function AiAgentActivityCard({
  activity,
  onOpenAgent,
}: Readonly<{
  activity: AiChatAgentActivity;
  onOpenAgent?(agentId: string): void;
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
            <div className='flex min-w-0 items-center gap-2 py-1'>
              <span
                aria-hidden='true'
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${agent.status === 'working' ? 'animate-pulse bg-foreground-secondary motion-reduce:animate-none' : 'bg-foreground-secondary/40'}`}
              />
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
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
