import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AgentCatalog } from '@repo/api-contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';

const client = new QueryClient();
const agentCatalog = vi.fn<(signal?: AbortSignal) => Promise<AgentCatalog>>();

vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useOptionalAgentSessionService: () => ({ queries: { client } }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({ localAi: { agentCatalog } }),
}));

afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

const answer = (signIn: 'checking' | 'signed-in'): AgentCatalog => ({
  registry: 'current',
  agents: [
    { id: 'acp:gemini', displayName: 'Gemini', tier: 'popular', signIn },
  ],
});

function Probe() {
  const { data } = useAgentCatalog();
  return <p>{data?.agents[0]?.signIn ?? 'none'}</p>;
}

it('refetches every 2 seconds while an agent is checking', async () => {
  vi.useFakeTimers();
  agentCatalog
    .mockResolvedValueOnce(answer('checking'))
    .mockResolvedValue(answer('signed-in'));
  render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText('checking')).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(agentCatalog).toHaveBeenCalledTimes(2);
  expect(screen.getByText('signed-in')).toBeTruthy();
});
