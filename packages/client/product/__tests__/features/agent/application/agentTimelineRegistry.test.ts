import type { AgentSessionEvent } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { EMPTY_AGENT_TIMELINE_SNAPSHOT } from '@/features/agent/application/agentTimelineStream';

function hangingOpen() {
  const opened: string[] = [];
  const open =
    (sessionId: string) => async (_since: number, signal: AbortSignal) => {
      opened.push(sessionId);
      return (async function* (): AsyncIterable<AgentSessionEvent> {
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        );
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
    expect(registry.getSnapshot('s1').pending).toEqual([
      { turnId: 't1', text: 'Hi' },
    ]);
    registry.dispose();
  });
});

it('replaces only the reader stream, preserving subscribers and replaying from zero under a unique revision', async () => {
  const calls: { origin: string; since: number; signal: AbortSignal }[] = [];
  let origin = 'first';
  const registry = createAgentTimelineRegistry({
    open: () => {
      const captured = origin;
      return async (since, signal) => {
        calls.push({ origin: captured, since, signal });
        return (async function* () {
          await new Promise((resolve) =>
            signal.addEventListener('abort', resolve, { once: true }),
          );
          yield* [];
        })();
      };
    },
  });
  const listener = vi.fn();
  const stop = registry.subscribe('chat', listener);
  const first = registry.getRevision('chat');
  origin = 'replacement';
  registry.reset('chat');
  await vi.waitFor(() =>
    expect(calls.map((call) => [call.origin, call.since])).toEqual([
      ['first', 0],
      ['replacement', 0],
    ]),
  );
  expect(calls[0]?.signal.aborted).toBe(true);
  expect(registry.getRevision('chat')).not.toBe(first);
  expect(listener).toHaveBeenCalled();
  const revision = registry.getRevision('chat');
  registry.dispose();
  expect(registry.getRevision('chat')).not.toBe(revision);
  const other = createAgentTimelineRegistry({ open: hangingOpen().open });
  expect(other.getRevision('chat')).not.toBe(registry.getRevision('chat'));
  stop();
  other.dispose();
});

it('keeps canvas observers on the replacement reader and releases them with the last borrower', async () => {
  const signals: AbortSignal[] = [];
  const registry = createAgentTimelineRegistry({
    graceMs: 0,
    open: () => async (_since, signal) => {
      signals.push(signal);
      return (async function* () {
        yield { kind: 'caught-up' as const, seq: 0 };
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })();
    },
  });
  const observer = vi.fn();
  const release = registry.observe('chat', observer);
  try {
    await vi.waitFor(() =>
      expect(observer).toHaveBeenCalledWith({ kind: 'ready' }),
    );
    observer.mockClear();
    registry.reset('chat');
    await vi.waitFor(() =>
      expect(observer).toHaveBeenCalledWith({ kind: 'ready' }),
    );
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    release();
    await vi.waitFor(() => expect(signals[1]?.aborted).toBe(true));
  } finally {
    registry.dispose();
  }
});
