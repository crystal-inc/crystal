import type { ComponentProps } from 'react';
import { AGENT_WORK_CELL_DELAYS_MS } from './agentWorkIndicatorTiming';
import './AgentCanvasOverlay.css';

/** Shared agent progress visual; its caller owns visibility and placement. */
export function AgentWorkIndicator({
  className = '',
  size = 'small',
  'aria-label': label = 'Agent working',
  ...props
}: Omit<ComponentProps<'span'>, 'children' | 'className'> & {
  className?: string;
  size?: 'small' | 'medium';
}) {
  return (
    <span
      {...props}
      className={`agent-work-indicator ${className}`}
      data-size={size}
      role='status'
      aria-label={label}
    >
      {AGENT_WORK_CELL_DELAYS_MS.map((delay, i) => (
        <i
          key={i}
          aria-hidden='true'
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}
