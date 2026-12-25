import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { AgentWorkIndicator } from './AgentWorkIndicator';
import './AgentWorkMark.css';

/** An agent at work, at the size of an icon in a row that says so in words. */
export function AgentWorkMark({
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<'span'>, 'children'>) {
  return (
    <span
      {...props}
      aria-hidden='true'
      className={cn(
        'agent-work-mark flex size-4 shrink-0 items-center justify-center',
        className,
      )}
    >
      <AgentWorkIndicator />
    </span>
  );
}
