import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AgentChatWork } from '@/features/editor/ui/agent-chat/AgentChatWork';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import type { AgentTimelineEventPayload as AgentSessionEventPayload } from '@/features/agent/domain/agentTimeline';

afterEach(cleanup);
function view(...payloads: AgentSessionEventPayload[]) {
  const timeline = foldAgentEvents(
    EMPTY_AGENT_TIMELINE,
    payloads.map((payload, index) => ({
      seq: index + 1,
      payload,
      turnId: 'turn',
      sessionPath: [],
      createdAt: '2026-11-02T12:00:00Z',
    })),
  );
  return buildAgentChatView({ timeline, pending: [] })[0]!;
}
it('reports recovery, then resumes work or shows Stopped when recovery fails', () => {
  const started = { kind: 'turn.started' as const, ordinal: 1 };
  const recovering = {
    kind: 'device.recovery' as const,
    status: 'running' as const,
  };
  const turn = view(started, recovering);
  const { rerender } = render(
    <AgentChatWork {...turn} hasWork>
      Saved progress
    </AgentChatWork>,
  );
  expect(screen.getByText('Recovering connection')).toBeTruthy();
  expect(screen.queryByText(/^Working/)).toBeNull();
  expect(screen.queryByRole('timer')).toBeNull();
  rerender(
    <AgentChatWork
      hasWork
      {...view(started, recovering, {
        kind: 'device.recovery',
        status: 'completed',
      })}
    >
      Saved progress
    </AgentChatWork>,
  );
  expect(screen.queryByText('Recovering connection')).toBeNull();
  expect(screen.getByText(/^Working/)).toBeTruthy();

  rerender(
    <AgentChatWork {...view(started, recovering)} hasWork>
      Saved progress
    </AgentChatWork>,
  );
  expect(screen.getByText('Recovering connection')).toBeTruthy();
  rerender(
    <AgentChatWork
      {...view(started, recovering, {
        kind: 'turn.failed',
        code: 'device-recovery-unavailable',
      })}
      hasWork
    >
      Saved progress
    </AgentChatWork>,
  );
  expect(screen.queryByText('Recovering connection')).toBeNull();
  expect(screen.getByText(/^Stopped/)).toBeTruthy();
});
