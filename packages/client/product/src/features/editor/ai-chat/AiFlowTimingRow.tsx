import type { AiChatTimingActivity } from '@/features/ai-agent/domain/aiTask';
import { Check, X } from '@repo/ui-kit/icons';

export function AiFlowTimingRow({
  activity,
}: Readonly<{ activity: AiChatTimingActivity }>) {
  const label =
    activity.status === 'working'
      ? 'Working for'
      : activity.status === 'completed'
        ? 'Worked for'
        : 'Stopped after';
  const duration =
    activity.elapsedSeconds < 60
      ? `${activity.elapsedSeconds}s`
      : `${Math.floor(activity.elapsedSeconds / 60)}m ${activity.elapsedSeconds % 60}s`;

  return (
    <div
      role='timer'
      aria-live='off'
      className='flex w-full items-center gap-3 text-title leading-6 text-app-label-muted'
    >
      {activity.status !== 'working' ? (
        <span
          aria-hidden='true'
          className='flex size-4 shrink-0 items-center justify-center'
        >
          {activity.status === 'completed' ? (
            <Check size={14} />
          ) : (
            <X size={14} />
          )}
        </span>
      ) : null}
      <span>
        {label}{' '}
        <span className='ml-1 inline-flex rounded-md bg-[var(--panel-input-bg)] px-2 py-0.5 text-label leading-4 tabular-nums'>
          {duration}
        </span>
      </span>
    </div>
  );
}
