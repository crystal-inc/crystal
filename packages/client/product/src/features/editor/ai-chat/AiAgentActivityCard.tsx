import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';

export function AiAgentActivityCard({
  activity,
}: Readonly<{ activity: AiChatAgentActivity }>) {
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
      className='rounded-[18px] border border-border bg-[var(--panel-input-bg)] p-3'
    >
      <div className='mb-2 flex items-center justify-between gap-3'>
        <span className='text-title font-medium text-foreground'>{label}</span>
        <span className='flex gap-1' aria-hidden='true'>
          {activity.agents.map((agent) => (
            <span
              key={agent.id}
              className={`h-1.5 w-1.5 rounded-full bg-[var(--app-ink)] ${
                agent.status === 'working' ? 'animate-pulse' : 'opacity-35'
              }`}
            />
          ))}
        </span>
      </div>
      <ul className='m-0 flex list-none flex-col gap-1.5 p-0'>
        {activity.agents.map((agent) => (
          <li
            key={agent.id}
            className='flex items-center justify-between gap-3 text-label'
          >
            <span className='truncate text-foreground'>{agent.label}</span>
            <span className='shrink-0 text-foreground-muted'>
              {agent.status === 'working'
                ? 'Working'
                : agent.status === 'stopped'
                  ? 'Stopped'
                  : 'Done'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
