import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentTimeline } from '@/features/agent/hooks/useAgentTimeline';
import { createFakeAgentSessionService } from '../_fakeAgentSessionService';

afterEach(cleanup);

describe('useAgentTimeline', () => {
  it('tracks the chosen session and returns an empty snapshot for a draft', async () => {
    const fake = createFakeAgentSessionService();
    const { result, rerender, unmount } = renderHook(({ sessionId }: { sessionId: string | null }) => useAgentTimeline(sessionId), {
      initialProps: { sessionId: null as string | null },
      wrapper: ({ children }) => <AgentSessionProvider service={fake.service}>{children}</AgentSessionProvider>,
    });
    expect(result.current.timeline.turns).toEqual([]);
    rerender({ sessionId: 's1' });
    act(() => fake.emit('s1', 't1', { kind: 'turn.queued', ordinal: 1, text: 'Draw a card', attachmentIds: [] }));
    await waitFor(() => expect(result.current.timeline.turns[0]?.userText).toBe('Draw a card'));
    rerender({ sessionId: null });
    expect(result.current.timeline.turns).toEqual([]);
    unmount();
    fake.service.dispose();
  });
});
