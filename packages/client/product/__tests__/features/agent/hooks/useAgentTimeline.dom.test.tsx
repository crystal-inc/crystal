import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import {
  useAgentTimeline,
  useAgentTimelineReplaying,
} from '@/features/agent/hooks/useAgentTimeline';
import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
  AgentSessionStreamItem,
} from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import type { AgentTimelineSnapshot } from '@/features/agent/application/agentTimelineStream';
import { createAgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { createFakeAgentSessionService } from '../_fakeAgentSessionService';

const event = (
  seq: number,
  payload: AgentSessionEventPayload,
): AgentSessionEvent => ({
  seq,
  turnId: 'finished-turn',
  sessionPath: [],
  createdAt: '2026-01-01T00:00:00Z',
  payload,
});

/** A session whose log replays one event at a time and stops after the turn
 *  has STARTED, until the test releases the rest of its history. */
function gatedReplay() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const timelines = createAgentTimelineRegistry({
    graceMs: 0,
    open: () => async (_sinceSeq, signal) =>
      (async function* (): AsyncGenerator<AgentSessionStreamItem> {
        yield event(1, { kind: 'turn.queued', ordinal: 1, text: 'Draw a card', attachmentIds: [] });
        yield event(2, { kind: 'turn.started', ordinal: 1 });
        await gate;
        yield event(3, { kind: 'turn.completed' });
        yield { kind: 'caught-up', seq: 3 };
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })(),
  });
  // The hook reads only the service's timelines.
  const service = { timelines } as unknown as AgentSessionService;
  return { service, timelines, release };
}

afterEach(cleanup);

describe('useAgentTimeline', () => {
  it('replays child-turn events into the parent timeline', async () => {
    const fake = createFakeAgentSessionService();
    const { result, unmount } = renderHook(() => useAgentTimeline('s1'), {
      wrapper: ({ children }) => <AgentSessionProvider service={fake.service}>{children}</AgentSessionProvider>,
    });
    act(() => {
      fake.emit('s1', 'parent',
        { kind: 'turn.queued', ordinal: 1, text: 'Two variants', attachmentIds: [] },
        { kind: 'agent.spawned', childSessionId: 'child-session', childTurnId: 'child-turn', toolCallId: 'spawn', index: 0, frameId: 'frame', name: 'Calm', brief: 'Make calm variant', modelId: 'crystal:test' },
      );
      fake.emitChild('s1', 'child-turn', ['child-session'], { kind: 'message.completed', step: 1, text: 'Calm finished.' });
    });
    await waitFor(() => expect(result.current.timeline.lastSeq).toBe(3));
    expect(result.current.timeline.turns).toMatchObject([{ turnId: 'parent', items: [{ kind: 'child', childSessionId: 'child-session', items: [{ kind: 'text', text: 'Calm finished.' }] }] }]);
    unmount();
    fake.service.dispose();
  });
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
  it('never surfaces a replayed intermediate state, only the settled history', async () => {
    const replay = gatedReplay();
    const seen: AgentTimelineSnapshot[] = [];
    const { result, unmount } = renderHook(
      () => {
        const snapshot = useAgentTimeline('s1');
        const replaying = useAgentTimelineReplaying('s1');
        seen.push(snapshot);
        return { snapshot, replaying };
      },
      {
        wrapper: ({ children }) => (
          <AgentSessionProvider service={replay.service}>{children}</AgentSessionProvider>
        ),
      },
    );
    // The replay has folded a RUNNING turn — that state happened days ago,
    // not now — and the chat keeps showing nothing for this session.
    await waitFor(() =>
      expect(replay.timelines.getSnapshot('s1').timeline.turns[0]?.phase).toBe('running'),
    );
    expect(result.current.snapshot.timeline.turns).toEqual([]);
    expect(result.current.replaying).toBe(true);
    await act(async () => replay.release());
    await waitFor(() => expect(result.current.snapshot.readyAtMs).toBeDefined());
    expect(result.current.replaying).toBe(false);
    expect(result.current.snapshot.timeline.turns).toMatchObject([
      { turnId: 'finished-turn', phase: 'completed' },
    ]);
    expect(
      seen.some((snapshot) =>
        snapshot.timeline.turns.some((turn) => turn.phase === 'running'),
      ),
    ).toBe(false);
    unmount();
  });
});
