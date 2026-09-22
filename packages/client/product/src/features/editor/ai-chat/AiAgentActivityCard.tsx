import { ActivityDot } from '@/shared/components/ActivityDot';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { ArrowUp, Check, MoreHorizontal, X } from '@repo/ui-kit/icons';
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
      data-expanded={activity.agents.length > 0 ? '' : undefined}
      className='activity-timeline-branch flex min-w-0 flex-col gap-2 whitespace-normal text-app-label-muted'
    >
      <div className='flex items-center gap-3 text-label leading-6'>
        <span
          aria-hidden='true'
          className='flex size-4 shrink-0 items-center justify-center'
        >
          <ActivityDot />
        </span>
        {label}
      </div>
      <ul className='m-0 ml-2 flex list-none flex-col gap-1 pb-1 pl-[21px]'>
        {activity.agents.map((agent) => {
          return (
            <li key={agent.id} className='min-w-0'>
              <div className='flex min-h-10 min-w-0 items-start gap-2 py-1.5'>
                {onOpenAgent ? (
                  <button
                    type='button'
                    aria-label={`Open ${agent.label}`}
                    title={agent.label}
                    className='group flex min-w-0 flex-1 flex-col items-start gap-1 rounded-sm text-left text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground'
                    onClick={() => onOpenAgent(agent.id)}
                  >
                    <span className='flex max-w-full items-center gap-1.5 text-title font-medium leading-6'>
                      <span className='truncate'>{agent.label}</span>
                      <ArrowUp
                        aria-hidden='true'
                        size={13}
                        className='shrink-0 rotate-45 text-app-label-muted transition-colors group-hover:text-foreground'
                      />
                    </span>
                    {agent.detail ? (
                      <span
                        className='block w-full break-words text-label leading-5 text-app-label-muted'
                        title={agent.detail}
                      >
                        {agent.detail}
                      </span>
                    ) : null}
                  </button>
                ) : (
                  <span className='flex min-w-0 flex-1 flex-col gap-1'>
                    <span className='block w-full truncate text-title font-medium leading-6 text-foreground'>
                      {agent.label}
                    </span>
                    {agent.detail ? (
                      <span
                        className='block w-full break-words text-label leading-5 text-app-label-muted'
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
                  className={`mt-1 flex size-5 shrink-0 items-center justify-center text-app-label-muted ${agent.status === 'working' ? '' : 'rounded-md bg-[var(--panel-input-bg)]'}`}
                >
                  {agent.status === 'working' ? (
                    <ActivityDot active />
                  ) : agent.status === 'stopped' ? (
                    <X aria-hidden='true' size={12} />
                  ) : (
                    <Check aria-hidden='true' size={12} />
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
