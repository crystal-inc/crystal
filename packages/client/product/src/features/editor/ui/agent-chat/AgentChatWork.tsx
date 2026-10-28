import { useCallback, useState, type ReactNode } from 'react';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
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

/** The work starts once: live content cannot be collapsed until the turn ends. */
export function AgentChatWork({
  phase,
  timing,
  children,
}: Pick<AgentChatTurnView, 'phase' | 'timing'> & {
  children: ReactNode;
}) {
  const running = phase === 'running' || phase === 'queued';
  const label = (
    <WorkDuration
      key={`${phase}:${timing?.startedAtMs ?? ''}`}
      phase={phase}
      timing={timing}
    />
  );
  if (running)
    return (
      <div
        role='group'
        aria-label='Agent activity'
        className='flex min-w-0 flex-col gap-2'
      >
        {label}
        <div className='flex min-w-0 flex-col gap-1.5'>{children}</div>
      </div>
    );
  return (
    <ActivityDisclosure label={label} name='Agent activity'>
      {children}
    </ActivityDisclosure>
  );
}

/** Consecutive tools share one preview, with a bounded scrollable history. */
export function AgentChatActivityGroup({
  label,
  active,
  children,
}: {
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <ActivityDisclosure
      name='Work between messages'
      label={
        <span
          role={active ? 'status' : undefined}
          aria-label={active ? 'Current activity' : undefined}
          aria-atomic={active || undefined}
          className={active ? 'agent-chat-current-label' : undefined}
        >
          {label}
        </span>
      }
      bounded
    >
      {children}
    </ActivityDisclosure>
  );
}

function ActivityDisclosure({
  label,
  name,
  bounded = false,
  children,
}: {
  label: ReactNode;
  name: string;
  bounded?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      aria-label={name}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className='min-w-0'
    >
      <summary
        aria-expanded={open}
        className='flex w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-[8px] pr-2 text-title leading-6 text-app-label-muted focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'
      >
        {label}
        <ChevronDown
          aria-hidden='true'
          size={12}
          className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </summary>
      {bounded ? (
        <ActivityItems>{children}</ActivityItems>
      ) : (
        <div className='mt-2 flex min-w-0 flex-col gap-1.5'>{children}</div>
      )}
    </details>
  );
}

const ACTIVITY_FADE_SIZE = '16px';
const ACTIVITY_FADE_MASK = edgeFadeMask('to bottom', '0px', ACTIVITY_FADE_SIZE);

function ActivityItems({ children }: { children: ReactNode }) {
  const measureRef = useCallback((viewport: HTMLDivElement | null) => {
    if (!viewport) return;
    const content = viewport.firstElementChild;
    if (!(content instanceof HTMLElement)) return;
    const measure = () => {
      // Measure the unpadded content so the extra inset cannot create overflow itself.
      const overflowing = content.scrollHeight > viewport.clientHeight;
      viewport.toggleAttribute('data-overflowing', overflowing);
      viewport.style.paddingBottom = overflowing ? ACTIVITY_FADE_SIZE : '';
      viewport.style.maskImage = overflowing ? ACTIVITY_FADE_MASK : '';
      viewport.style.webkitMaskImage = overflowing ? ACTIVITY_FADE_MASK : '';
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={measureRef}
      className='agent-chat-activity-viewport mt-1 max-h-50 overflow-y-auto overscroll-contain'
    >
      <div className='agent-chat-activity-items flex flex-col gap-1'>
        {children}
      </div>
    </div>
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
