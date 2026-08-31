import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { AgentRunTiming } from '@/features/ai-agent/agentRunState';
import { AiFlowTimingRow } from './AiFlowTimingRow';

export function AgentRunTimingRow({
  timing,
  status,
}: Readonly<{
  timing: AgentRunTiming;
  status: 'working' | 'completed' | 'stopped';
}>) {
  const [now, setNow] = useState(Date.now);

  useMountEffect(() => {
    if (status !== 'working') return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  });

  const elapsedSeconds = Math.max(
    0,
    Math.floor(((timing.endedAt ?? now) - timing.startedAt) / 1_000),
  );

  return (
    <AiFlowTimingRow
      activity={{ kind: 'run-timing', status, elapsedSeconds }}
    />
  );
}
