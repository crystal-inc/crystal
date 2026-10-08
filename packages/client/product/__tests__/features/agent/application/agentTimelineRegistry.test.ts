import type { AgentSessionEvent } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { EMPTY_AGENT_TIMELINE_SNAPSHOT } from '@/features/agent/application/agentTimelineStream';

function hangingOpen() {
  const opened: string[] = [];
  const open = (sessionId: string) => async (_since: number, signal: AbortSignal) => {
    opened.push(sessionId);
    return (async function* (): AsyncIterable<AgentSessionEvent> {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      yield* [];
    })();
  };
  return { opened, open };
}

describe('agent timeline registry', () => {
  it('shares raw-event and snapshot subscriptions and retains an event-only owner', async () => {
    const { opened, open } = hangingOpen();
    const registry = createAgentTimelineRegistry({ open, graceMs: 0 });
    const stopEvents = registry.subscribeEvents('s1', vi.fn());
    const stopSnapshots = registry.subscribe('s1', vi.fn());
    await vi.waitFor(() => expect(opened).toEqual(['s1']));
    stopSnapshots();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(registry.getSnapshot('s1')).not.toBe(EMPTY_AGENT_TIMELINE_SNAPSHOT);
    stopEvents();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(registry.getSnapshot('s1')).toBe(EMPTY_AGENT_TIMELINE_SNAPSHOT);
    registry.dispose();
  });

  it('shares one stream per session and releases it after the last subscriber', async () => {
    const { opened, open } = hangingOpen();
    const registry = createAgentTimelineRegistry({ open, graceMs: 0 });
    expect(registry.getSnapshot('s1')).toBe(EMPTY_AGENT_TIMELINE_SNAPSHOT);
    const first = registry.subscribe('s1', vi.fn());
    const second = registry.subscribe('s1', vi.fn());
    await vi.waitFor(() => expect(opened).toEqual(['s1']));
    first();
    second();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(registry.getSnapshot('s1')).toBe(EMPTY_AGENT_TIMELINE_SNAPSHOT);
    registry.subscribe('s1', vi.fn());
    await vi.waitFor(() => expect(opened).toEqual(['s1', 's1']));
    registry.dispose();
  });

  it('keeps a pending turn noted just before the panel subscribes', async () => {
    const { open } = hangingOpen();
    const registry = createAgentTimelineRegistry({ open, graceMs: 1_000 });
    registry.notePending('s1', { turnId: 't1', text: 'Hi' });
    registry.subscribe('s1', vi.fn());
    expect(registry.getSnapshot('s1').pending).toEqual([{ turnId: 't1', text: 'Hi' }]);
    registry.dispose();
  });
});
