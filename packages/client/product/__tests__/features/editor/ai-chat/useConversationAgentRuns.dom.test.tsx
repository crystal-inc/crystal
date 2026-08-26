import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunEvent } from '@repo/api-contracts';
import { useConversationAgentRuns } from '@/features/editor/ai-chat/useConversationAgentRuns';

vi.mock('@/shared/api/client', () => ({
  apiClient: { ai: { stopNode: vi.fn() } },
}));

const terminalSequence: readonly AgentRunEvent[] = [
  { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
  {
    kind: 'agent.discovered',
    runId: 'run-1',
    node: {
      id: 'root',
      parentId: null,
      label: 'Root',
      status: 'running',
      capabilities: { directInput: false, targetedStop: false },
    },
  },
  {
    kind: 'turn.terminal',
    runId: 'run-1',
    nodeId: 'root',
    turnId: 'turn-root',
    outcome: 'failed',
  },
  { kind: 'run.terminal', runId: 'run-1', outcome: 'failed' },
  { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
];

function Harness() {
  const runs = useConversationAgentRuns();
  const state = runs.get('conversation-1').state;

  return (
    <>
      <output>
        {state.kind === 'terminal'
          ? `${state.kind}:${state.outcome}`
          : state.kind}
      </output>
      <button
        type='button'
        onClick={() => {
          runs.begin('conversation-1');
          for (const event of terminalSequence) {
            runs.observe('conversation-1', event);
          }
        }}
      >
        Deliver lifecycle
      </button>
    </>
  );
}

afterEach(cleanup);

describe('useConversationAgentRuns', () => {
  it('keeps the first run terminal authoritative when a duplicate conflicts', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Deliver lifecycle' }));

    expect(screen.getByText('terminal:failed')).toBeTruthy();
  });
});
