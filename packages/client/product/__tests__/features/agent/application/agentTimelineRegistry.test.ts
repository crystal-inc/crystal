import {
  AgentSessionEventSchema,
  type AgentSessionEvent,
} from '@repo/api-contracts';
import { createAgentArtifactResolver } from '@/features/agent/domain/agentArtifacts';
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

it('hides retired Focus cards while replaying child text, references and legacy project cards', async () => {
  const record = (
    seq: number,
    payload: AgentSessionEvent['payload'],
    child = false,
  ): AgentSessionEvent =>
    AgentSessionEventSchema.parse({
      seq,
      payload,
      turnId: child ? 'child-turn' : 't1',
      sessionPath: child ? ['child'] : [],
      createdAt: '2026-11-13T12:00:00Z',
    });
  const image = `sha256:${'a'.repeat(64)}`;
  const text =
    'Keep the result: ![Old](artifact:old) ![Preview](artifact:browser) ![Repository](artifact:repository) ![Image](/tmp/result.png)';
  const records = [
    record(1, { kind: 'turn.started', ordinal: 1 }),
    record(2, {
      kind: 'agent.spawned',
      childSessionId: 'child',
      childTurnId: 'child-turn',
      toolCallId: 'spawn',
      index: 0,
      frameId: 'frame',
      name: null,
      brief: 'Preview',
      modelId: 'crystal:test',
    }),
    record(
      3,
      {
        kind: 'artifact.available',
        toolCallId: 'old-card',
        artifact: {
          kind: 'ui',
          id: 'old',
          component: 'action-card',
          title: 'Old preview',
          action: { type: 'open-focus', pageId: 'p1', nodeId: 'frame' },
          references: [],
        },
      },
      true,
    ),
    record(
      4,
      {
        kind: 'artifact.available',
        toolCallId: 'browser-card',
        artifact: {
          kind: 'ui',
          id: 'browser',
          component: 'action-card',
          title: 'Preview',
          action: { type: 'open-browser', url: 'http://localhost:5173' },
          references: [],
        },
      },
      true,
    ),
    record(
      5,
      {
        kind: 'artifact.available',
        toolCallId: 'look',
        artifact: {
          kind: 'image',
          id: image,
          assetRef: image,
          references: ['/tmp/result.png'],
        },
      },
      true,
    ),
    record(
      6,
      {
        kind: 'artifact.available',
        toolCallId: 'repository-card',
        artifact: {
          kind: 'ui',
          id: 'repository',
          component: 'action-card',
          title: 'Connect repository',
          action: {
            type: 'connect-project',
            repositoryUrl: 'https://github.com/acme/site',
          },
          references: [],
        },
      },
      true,
    ),
    record(7, { kind: 'message.completed', step: 1, text }, true),
  ];
  const before = structuredClone(records);
  const cursors: number[] = [];
  const registry = createAgentTimelineRegistry({
    reconnectDelaysMs: [0],
    open: () => async (since, signal) => {
      cursors.push(since);
      return (async function* () {
        if (since === 0) {
          yield* records.slice(0, 3);
          throw new Error('disconnect after the historical card');
        }
        yield* records.slice(3);
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        );
      })();
    },
  });
  const seen: number[] = [];
  const stop = registry.subscribeEvents('s1', (event) => seen.push(event.seq));
  try {
    await vi.waitFor(() =>
      expect(registry.getSnapshot('s1').timeline.lastSeq).toBe(7),
    );
    const timeline = registry.getSnapshot('s1').timeline;
    expect(cursors).toEqual([0, 3]);
    expect(timeline.artifacts?.map((entry) => entry.artifact.id)).toEqual([
      'browser',
      image,
      'repository',
    ]);
    const child = timeline.turns[0]?.items.find(
      (item) => item.kind === 'child',
    );
    expect(child?.items.filter((item) => item.kind === 'ui')).toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({ id: 'browser' }),
      }),
      expect.objectContaining({
        artifact: expect.objectContaining({ id: 'repository' }),
      }),
    ]);
    expect(child?.items).toContainEqual(
      expect.objectContaining({ kind: 'text', text }),
    );
    const resolve = createAgentArtifactResolver(timeline.artifacts ?? []);
    expect(resolve('artifact:old')).toBeUndefined();
    expect(resolve('artifact:browser')).toMatchObject({ id: 'browser' });
    expect(resolve('artifact:repository')).toMatchObject({
      action: {
        type: 'connect-project',
        repositoryUrl: 'https://github.com/acme/site',
      },
    });
    expect(resolve('/tmp/result.png')).toMatchObject({
      kind: 'image',
      assetRef: image,
    });
    expect(seen).toEqual([1, 2, 4, 5, 6, 7]);
    expect(records).toEqual(before);
  } finally {
    stop();
    registry.dispose();
  }
});
