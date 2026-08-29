import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAvailableAgentModels } from '@/features/ai-agent/queries/useAvailableAgentModels';

const listModels = vi.hoisted(() =>
  vi.fn(async () => ({
    models: [{ id: 'claude-sonnet', displayName: 'Claude Sonnet' }],
    diagnostics: [],
  })),
);

vi.mock('@/shared/api/orpc', () => ({
  orpc: {
    ai: {
      listModels: {
        queryOptions: () => ({
          queryKey: ['ai', 'models'],
          queryFn: listModels,
        }),
      },
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('available agent models query', () => {
  it('loads the server catalogue through TanStack Query', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(useAvailableAgentModels, { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listModels).toHaveBeenCalledOnce();
    expect(result.current.data).toEqual({
      models: [{ id: 'claude-sonnet', displayName: 'Claude Sonnet' }],
      diagnostics: [],
    });
  });
});
