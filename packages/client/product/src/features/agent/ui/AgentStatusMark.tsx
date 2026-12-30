import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  AGENT_FILE_STATUS_LABELS,
  type AgentFileStatus,
} from '../domain/agentFileStatus';
import { AgentWorkMark } from './AgentWorkMark';
import { AGENT_WORK_CELL_DELAYS_MS } from './agentWorkIndicatorTiming';
import './AgentStatusMark.css';

/**
 * What the agent is up to, at the size of an icon in a row. Work moves; every other status is the
 * same squares at rest, told apart by colour and, for who cannot see it, in words.
 */
export function AgentStatusMark({
  status,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<'span'>, 'children'> & {
  status: AgentFileStatus;
}) {
  const label = AGENT_FILE_STATUS_LABELS[status];
  return (
    <span
      title={label}
      {...props}
      data-agent-status={status}
      className={cn(
        'flex size-4 shrink-0 items-center justify-center',
        className,
      )}
    >
      {status === 'working' ? (
        <AgentWorkMark />
      ) : (
        <span aria-hidden='true' className='agent-status-squares'>
          {AGENT_WORK_CELL_DELAYS_MS.map((_, cell) => (
            <i key={cell} />
          ))}
        </span>
      )}
      <span className='sr-only'>{label}</span>
    </span>
  );
}
