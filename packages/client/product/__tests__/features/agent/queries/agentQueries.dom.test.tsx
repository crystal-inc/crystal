import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { createFakeAgentSessionService } from '../_fakeAgentSessionService';

afterEach(cleanup);

describe('agent queries', () => {
  it('loads models and sessions through the current service', async () => {
    const fake = createFakeAgentSessionService();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><AgentSessionProvider service={fake.service}>{children}</AgentSessionProvider></QueryClientProvider>
    );
    const models = renderHook(useAgentModels, { wrapper });
    const sessions = renderHook(() => useAgentSessions('doc-1'), { wrapper });
    await waitFor(() => expect(models.result.current.isSuccess && sessions.result.current.isSuccess).toBe(true));
    expect(models.result.current.data?.models[0]?.id).toBe('crystal:e2e:scripted');
    expect(sessions.result.current.data).toEqual([]);
    fake.service.dispose();
  });

  it('only loads an image for a session and returns a data URL', async () => {
    const fake = createFakeAgentSessionService();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><AgentSessionProvider service={fake.service}>{children}</AgentSessionProvider></QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ sessionId }: { sessionId: string | null }) => useAgentLookImage(sessionId, 'sha256:abc'), {
      initialProps: { sessionId: null as string | null }, wrapper,
    });
    expect(result.current.fetchStatus).toBe('idle');
    rerender({ sessionId: 'session-1' });
    await waitFor(() => expect(result.current.data).toBe('data:image/png;base64,iVBORw0KGgo='));
    fake.service.dispose();
  });
});
