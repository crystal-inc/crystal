import type { AiChatTimingActivity } from '@/features/ai-agent/domain/aiTask';

export function AiFlowTimingRow({
  activity,
}: Readonly<{ activity: AiChatTimingActivity }>) {
  const label =
    activity.status === 'working'
      ? `Working for ${activity.elapsedSeconds}s`
      : activity.status === 'completed'
        ? `Worked for ${activity.elapsedSeconds}s`
        : `Stopped after ${activity.elapsedSeconds}s`;

  return (
    <div
      role='timer'
      aria-live='off'
      className='w-full text-title leading-6 tabular-nums text-app-label-muted'
    >
      {label}
    </div>
  );
}
