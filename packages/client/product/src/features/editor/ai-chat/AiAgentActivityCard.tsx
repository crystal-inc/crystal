import { ContextMenu } from '@repo/ui-kit/overlays';
import { Check, MoreHorizontal, X } from '@repo/ui-kit/icons';
import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';

export function AiAgentActivityCard({
  activity,
  onOpenAgent,
  onStopAgent,
  canStopAgent,
}: Readonly<{
  activity: AiChatAgentActivity;
  onOpenAgent?(agentId: string): void;
  onStopAgent?(agentId: string): void;
  canStopAgent?(agentId: string): boolean;
}>) {
  const workingCount = activity.agents.filter(
    (agent) => agent.status === 'working',
  ).length;
  const stopped = activity.agents.some((agent) => agent.status === 'stopped');
  const label = stopped
    ? 'Flow stopped'
    : workingCount === 0
      ? 'All agents finished'
      : `${workingCount} agent${workingCount === 1 ? '' : 's'} working`;

  return (
    <section
      aria-label={label}
      role='status'
      className='flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/70 whitespace-normal text-app-label-muted'
    >
      <div className='border-b border-border/70 px-3 py-2.5 text-title font-normal leading-6 text-app-label-muted'>
        {label}
      </div>
      <ul className='m-0 flex list-none flex-col py-1'>
        {activity.agents.map((agent) => (
          <li key={agent.id} className='min-w-0'>
            <div className='flex min-h-10 min-w-0 items-center gap-3 px-3 py-2'>
              {onOpenAgent ? (
                <button
                  type='button'
                  aria-label={`Open ${agent.label}`}
                  className='flex min-w-0 flex-1 flex-col gap-0.5 items-start text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground'
                  onClick={() => onOpenAgent(agent.id)}
                >
                  <span className='block w-full truncate text-title leading-6'>
                    {agent.label}
                  </span>
                  {agent.detail ? (
                    <span
                      className='block w-full truncate text-label leading-5 text-app-label-muted'
                      title={agent.detail}
                    >
                      {agent.detail}
                    </span>
                  ) : null}
                </button>
              ) : (
                <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <span className='block w-full truncate text-title leading-6'>
                    {agent.label}
                  </span>
                  {agent.detail ? (
                    <span
                      className='block w-full truncate text-label leading-5 text-app-label-muted'
                      title={agent.detail}
                    >
                      {agent.detail}
                    </span>
                  ) : null}
                </span>
              )}
              {agent.status === 'working' &&
              onStopAgent &&
              canStopAgent?.(agent.id) ? (
                <ContextMenu>
                  <ContextMenu.ButtonTrigger
                    label={`Actions for ${agent.label}`}
                    className='flex size-6 items-center justify-center rounded-md text-app-label-muted hover:bg-app-row-hover hover:text-foreground'
                  >
                    <MoreHorizontal aria-hidden='true' size={14} />
                  </ContextMenu.ButtonTrigger>
                  <ContextMenu.Content>
                    <ContextMenu.Item onSelect={() => onStopAgent(agent.id)}>
                      Stop {agent.label}
                    </ContextMenu.Item>
                  </ContextMenu.Content>
                </ContextMenu>
              ) : null}
              <span
                role='img'
                aria-label={
                  agent.status === 'working'
                    ? 'Working'
                    : agent.status === 'stopped'
                      ? 'Stopped'
                      : 'Done'
                }
                title={
                  agent.status === 'working'
                    ? 'Working'
                    : agent.status === 'stopped'
                      ? 'Stopped'
                      : 'Done'
                }
                className='flex size-5 shrink-0 items-center justify-center text-app-label-muted'
              >
                {agent.status === 'working' ? (
                  <span
                    aria-hidden='true'
                    className='size-3.5 animate-spin rounded-full border-[1.5px] border-current border-r-transparent motion-reduce:animate-none'
                  />
                ) : agent.status === 'stopped' ? (
                  <X aria-hidden='true' size={16} />
                ) : (
                  <Check aria-hidden='true' size={16} />
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
