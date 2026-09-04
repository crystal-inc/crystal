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
      className='-mb-2 w-full border-b border-border/50 pb-3 text-label leading-relaxed text-foreground-subtle'
    >
      {label}
    </div>
  );
}
