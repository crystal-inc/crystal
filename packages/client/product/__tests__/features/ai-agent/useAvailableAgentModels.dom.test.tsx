import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAvailableAgentModels } from '@/features/ai-agent/queries/useAvailableAgentModels';
import { ConversationProvider } from '@/features/conversations/context/ConversationContext';
import type { ConversationService } from '@/features/conversations/service';

const listModels = vi.hoisted(() =>
  vi.fn(async () => ({
    models: [
      {
        id: 'device:claude:sonnet',
        displayName: 'Claude Sonnet',
        executionLocation: 'device',
        availability: 'available',
      },
    ],
    diagnostics: [],
  })),
);

vi.mock('@/features/auth/core/hooks/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    principal: { userId: 'user', sessionId: 'session' },
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('available agent models query', () => {
  it('loads the merged execution catalogue through TanStack Query', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const service = {
      aiExecution: { discover: listModels },
    } as unknown as ConversationService;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ConversationProvider service={service}>
          {children}
        </ConversationProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(useAvailableAgentModels, { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listModels).toHaveBeenCalledOnce();
    expect(result.current.data).toEqual({
      models: [
        {
          id: 'device:claude:sonnet',
          displayName: 'Claude Sonnet',
          executionLocation: 'device',
          availability: 'available',
        },
      ],
      diagnostics: [],
    });
  });
});
