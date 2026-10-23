import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { ChevronDown } from '@repo/ui-kit/icons';
import type { AgentChatTurnView } from '@/features/agent/domain/agentChatView';

const WORK_LABELS = {
  queued: 'Waiting',
  running: 'Working',
  completed: 'Worked',
  failed: 'Stopped',
  cancelled: 'Stopped',
} satisfies Record<AgentChatTurnView['phase'], string>;

function WorkDuration({
  timing,
  phase,
}: Pick<AgentChatTurnView, 'timing' | 'phase'>) {
  const [now, setNow] = useState(Date.now);
  useMountEffect(() => {
    if (phase !== 'running' || !timing) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  });
  const stopped = phase === 'failed' || phase === 'cancelled';
  const label = WORK_LABELS[phase];
  const seconds = timing
    ? Math.max(
        0,
        Math.floor(((timing.endedAtMs ?? now) - timing.startedAtMs) / 1_000),
      )
    : null;
  const duration =
    seconds === null
      ? null
      : seconds < 60
        ? `${seconds}s`
        : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return (
    <span
      role={timing ? 'timer' : undefined}
      aria-live='off'
      className='flex min-w-0 items-center gap-2 text-title leading-6 text-app-label-muted'
    >
      <span>
        {label}
        {duration ? (stopped ? ' after ' : ' for ') : ''}
      </span>
      {duration ? (
        <span className='inline-flex rounded-md bg-[var(--panel-input-bg)] px-2 py-0.5 text-label leading-4 tabular-nums'>
          {duration}
        </span>
      ) : null}
    </span>
  );
}

/** A single entry point to the complete work log, live or finished. */
export function AgentChatWork({
  phase,
  timing,
  open,
  onOpenChange,
  children,
}: Pick<AgentChatTurnView, 'phase' | 'timing'> & {
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  return (
    <details
      aria-label='Agent activity'
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
      className='group/agent-work min-w-0'
    >
      <summary
        aria-expanded={open}
        className='flex w-fit cursor-pointer list-none items-center gap-2 rounded-[8px] py-1 pr-2 text-title leading-6 text-app-label-muted focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'
      >
        <WorkDuration
          key={`${phase}:${timing?.startedAtMs ?? ''}`}
          phase={phase}
          timing={timing}
        />
        <ChevronDown
          aria-hidden='true'
          size={12}
          className='shrink-0 transition-transform group-open/agent-work:rotate-180 motion-reduce:transition-none'
        />
      </summary>
      <div className='agent-chat-activity-items mt-1 flex flex-col gap-1'>
        {children}
      </div>
    </details>
  );
}

/** Quiet live progress; the shimmer stops with the turn and respects reduced motion. */
export function AgentChatCurrentActivity({ label }: { label: string }) {
  return (
    <div
      role='status'
      aria-label='Current activity'
      aria-atomic='true'
      className='min-w-0 py-1 text-title leading-6 text-app-label-muted'
    >
      <span className='agent-chat-current-label'>{label}</span>
    </div>
  );
}
