import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { AgentChatDisclosure } from './AgentChatActivity';
import type { AgentChatTurnView } from '@/features/agent/domain/agentChatView';

const WORK_LABELS = {
  queued: 'Waiting',
  running: 'Working',
  paused: 'Stopped',
  completed: 'Worked',
  failed: 'Stopped',
  cancelled: 'Stopped',
} satisfies Record<AgentChatTurnView['phase'], string>;

function WorkDuration({
  timing,
  phase,
  connectionLost,
  recovering,
}: Pick<AgentChatTurnView, 'timing' | 'phase' | 'recovering'> & {
  connectionLost?: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useMountEffect(() => {
    if (phase !== 'running' || !timing || connectionLost || recovering) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  });
  const stopped =
    phase === 'paused' || phase === 'failed' || phase === 'cancelled';
  const label = connectionLost
    ? 'Connection lost'
    : recovering
      ? 'Recovering connection'
      : WORK_LABELS[phase];
  const seconds =
    timing &&
    (phase === 'running' || timing.endedAtMs !== null) &&
    !connectionLost &&
    !recovering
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
      role={duration !== null ? 'timer' : undefined}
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

/** Keep work visible while a turn runs or is paused. Archive it after the turn ends. */
export function AgentChatWork({
  phase,
  timing,
  connectionLost,
  recovering,
  hasWork,
  children,
}: Pick<AgentChatTurnView, 'phase' | 'timing' | 'recovering'> & {
  hasWork: boolean;
  children: ReactNode;
  connectionLost?: boolean;
}) {
  const running = phase === 'running' || phase === 'queued';
  const showWork = running || phase === 'paused';
  const label = (
    <WorkDuration
      key={`${phase}:${timing?.startedAtMs ?? ''}:${running && !!connectionLost}:${!!recovering}`}
      phase={phase}
      timing={timing}
      recovering={phase === 'running' && recovering}
      connectionLost={running && connectionLost}
    />
  );
  if (showWork || !hasWork)
    return (
      <div
        role='group'
        aria-label='Agent activity'
        className='flex min-w-0 flex-col gap-2'
      >
        {label}
        {showWork ? (
          <div className='flex min-w-0 flex-col gap-1.5'>{children}</div>
        ) : null}
      </div>
    );
  return (
    <AgentChatDisclosure label={label} name='Agent activity'>
      {children}
    </AgentChatDisclosure>
  );
}
