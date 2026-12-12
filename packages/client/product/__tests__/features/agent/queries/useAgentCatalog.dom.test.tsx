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
vi.mock('@/platform/clientHostRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/clientHostRegistry')>()),
  getOptionalClientHost: () => ({ localAi: { agentCatalog } }),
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

function Readers({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => <Probe key={index} />);
}

it.each([
  ['idle', 'signed-in', 60_000, 13_000],
  ['checking', 'checking', 2_000, 700],
] as const)(
  'refetches once per interval however many readers mounted, at staggered times (%s)',
  async (_name, signIn, interval, stagger) => {
    vi.useFakeTimers();
    agentCatalog.mockResolvedValue(answer(signIn));
    const readers = (count: number) => (
      <QueryClientProvider client={client}>
        <Readers count={count} />
      </QueryClientProvider>
    );
    const { rerender } = render(readers(1));
    await act(() => vi.advanceTimersByTimeAsync(0));
    for (const count of [2, 3, 4]) {
      await act(() => vi.advanceTimersByTimeAsync(stagger));
      rerender(readers(count));
      await act(() => vi.advanceTimersByTimeAsync(0));
    }
    const before = agentCatalog.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(interval * 10));
    // Each answer restarts every reader's interval together, so their timers fire at once and
    // share the one fetch in flight: 4 readers, 10 intervals, 10 fetches.
    expect(agentCatalog.mock.calls.length - before).toBe(10);
  },
);
