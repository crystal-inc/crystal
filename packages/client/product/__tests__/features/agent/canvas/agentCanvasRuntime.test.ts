import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionEvent } from '@repo/api-contracts';
import {
  EMPTY_AGENT_TIMELINE_SNAPSHOT,
  type AgentTimelineSnapshot,
} from '@/features/agent/application/agentTimelineStream';
import type { AgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { AGENT_CANVAS_COMMIT_WAIT_MS } from '@/features/agent/canvas/canvasActivity';
import { createAgentCanvasRuntime } from '@/features/agent/canvas/agentCanvasRuntime';

afterEach(() => vi.useRealTimers());

function source() {
  const events = new Set<(event: AgentSessionEvent) => void>();
  const snapshots = new Set<() => void>();
  let snapshot: AgentTimelineSnapshot = EMPTY_AGENT_TIMELINE_SNAPSHOT;
  const registry: AgentTimelineRegistry = {
    subscribe: (_sessionId, listener) => {
      snapshots.add(listener);
      return () => {
        snapshots.delete(listener);
      };
    },
    subscribeEvents: (_sessionId, listener) => {
      events.add(listener);
      return () => {
        events.delete(listener);
      };
    },
    retryConnection: () => undefined,
    getSnapshot: () => snapshot,
    notePending: () => {},
    observe: () => () => {},
    reset: () => {},
    getRevision: () => '',
    subscribeRevision: () => () => {},
    dispose: () => {},
  };
  const deliver = (event: AgentSessionEvent) => {
    if (event.payload.kind === 'stream.ready')
      snapshot = { ...snapshot, connection: 'live', readyAtMs: Date.now() };
    else {
      let active = snapshot.activeCanvasTargets ?? [];
      if (event.payload.kind === 'tool.canvas-targets')
        active = [...active, event];
      if (
        event.payload.kind === 'tool.completed' ||
        event.payload.kind === 'tool.canvas-committed' ||
        event.payload.kind === 'tool.failed'
      ) {
        const toolCallId = event.payload.toolCallId;
        active = active.filter(
          (target) =>
            target.payload.kind !== 'tool.canvas-targets' ||
            target.payload.toolCallId !== toolCallId,
        );
      }
      snapshot = {
        ...snapshot,
        timeline: { ...snapshot.timeline, lastSeq: event.seq },
        activeCanvasTargets: active,
      };
    }
    for (const listener of events) listener(event);
  };
  return {
    registry,
    events,
    snapshots,
    deliver,
    setSnapshot: (next: AgentTimelineSnapshot) => {
      snapshot = next;
      for (const listener of snapshots) listener();
    },
    ready: () =>
      deliver({
        seq: 0,
        turnId: null,
        sessionPath: [],
        createdAt: new Date().toISOString(),
        payload: { kind: 'stream.ready' },
      }),
    close: () => {
      snapshot = { ...snapshot, connection: 'closed' };
      for (const listener of snapshots) listener();
    },
  };
}

describe('canvas activity owner lifecycle', () => {
  it('hydrates ongoing work from a shared stream but suppresses completed reconnect replay', () => {
    const stream = source();
    const target: AgentSessionEvent = {
      seq: 4,
      turnId: 'turn',
      sessionPath: [],
      createdAt: '2026-01-01',
      payload: {
        kind: 'tool.canvas-targets',
        toolCallId: 'tool',
        targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['hero'] }],
      },
    };
    stream.setSnapshot({
      ...EMPTY_AGENT_TIMELINE_SNAPSHOT,
      connection: 'live',
      readyAtMs: 100,
      timeline: { lastSeq: 9, turns: [] },
      activeCanvasTargets: [target],
    });
    const runtime = createAgentCanvasRuntime({
      timelines: stream.registry,
      sessionId: 'session',
      pageId: 'page',
    });
    const unsubscribe = runtime.subscribe(() => {});
    expect(runtime.getSnapshot()).toMatchObject([
      { nodeIds: ['hero'], phase: 'working' },
    ]);
    stream.setSnapshot({
      ...EMPTY_AGENT_TIMELINE_SNAPSHOT,
      connection: 'reconnecting',
    });
    expect(runtime.getSnapshot()).toMatchObject([
      { nodeIds: ['hero'], phase: 'working' },
    ]);
    stream.deliver({
      ...target,
      seq: 10,
      payload: {
        kind: 'tool.completed',
        toolCallId: 'tool',
        name: 'edit',
        subject: null,
        count: 1,
        changedIds: ['hero'],
        lint: null,
      },
    });
    stream.ready();
    expect(runtime.getSnapshot()).toEqual([]);
    unsubscribe();
  });

  it('shares its subscription, expires completed work, and releases timers/listeners on unmount', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-08T17:30:00Z'));
    const stream = source();
    const runtime = createAgentCanvasRuntime({
      timelines: stream.registry,
      sessionId: 'session',
      pageId: 'page',
    });
    const first = runtime.subscribe(() => {});
    const last = runtime.subscribe(() => {});
    stream.ready();
    expect(stream.events.size).toBe(1);
    const base = {
      turnId: 'turn',
      sessionPath: [],
      createdAt: new Date().toISOString(),
    };
    stream.deliver({
      ...base,
      seq: 1,
      payload: {
        kind: 'tool.canvas-targets',
        toolCallId: 'tool',
        targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['hero'] }],
      },
    });
    expect(runtime.getSnapshot()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    stream.deliver({
      ...base,
      seq: 2,
      payload: {
        kind: 'tool.completed',
        toolCallId: 'tool',
        name: 'edit',
        subject: null,
        count: 1,
        changedIds: ['hero'],
        lint: null,
      },
    });
    expect(runtime.getSnapshot()[0].phase).toBe('settled');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(2_000);
    expect(runtime.getSnapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    first();
    expect(stream.events.size).toBe(1);
    last();
    expect(stream.events.size).toBe(0);
    expect(runtime.getSnapshot()).toEqual([]);
  });

  it('unmount during work clears activity and prevents later delivery from reviving it', () => {
    vi.useFakeTimers();
    const stream = source();
    const runtime = createAgentCanvasRuntime({
      timelines: stream.registry,
      sessionId: 'session',
      pageId: 'page',
    });
    const unsubscribe = runtime.subscribe(() => {});
    stream.ready();
    const event: AgentSessionEvent = {
      seq: 1,
      turnId: 'turn',
      sessionPath: [],
      createdAt: new Date().toISOString(),
      payload: {
        kind: 'tool.canvas-targets',
        toolCallId: 'tool',
        targets: [{ operation: 'read', pageId: 'page', nodeIds: ['hero'] }],
      },
    };
    stream.deliver(event);
    expect(runtime.getSnapshot()).toHaveLength(1);
    unsubscribe();
    stream.deliver({ ...event, seq: 2 });
    expect(runtime.getSnapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears an active animation when access is lost and the stream closes permanently', () => {
    const stream = source();
    const runtime = createAgentCanvasRuntime({
      timelines: stream.registry,
      sessionId: 'session',
      pageId: 'page',
    });
    const unsubscribe = runtime.subscribe(() => {});
    stream.ready();
    stream.deliver({
      seq: 1,
      turnId: 'turn',
      sessionPath: [],
      createdAt: new Date().toISOString(),
      payload: {
        kind: 'tool.canvas-targets',
        toolCallId: 'tool',
        targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['hero'] }],
      },
    });
    expect(runtime.getSnapshot()).toHaveLength(1);
    stream.close();
    expect(runtime.getSnapshot()).toEqual([]);
    unsubscribe();
    expect(stream.snapshots.size).toBe(0);
  });
});

function commitScenario(operation: 'edit' | 'remove' = 'edit') {
  const stream = source();
  const head = createWorkspaceHeadController('doc');
  const runtime = createAgentCanvasRuntime({
    timelines: stream.registry,
    sessionId: 'session',
    pageId: 'page',
    head: head.store,
  });
  const release = runtime.subscribe(() => {});
  stream.ready();
  const base = { turnId: 'turn', sessionPath: [], createdAt: '2026-01-01' };
  stream.deliver({
    ...base,
    seq: 1,
    payload: {
      kind: 'tool.canvas-targets',
      toolCallId: 'tool',
      targets: [{ operation, pageId: 'page', nodeIds: ['hero'] }],
    },
  });
  stream.deliver({
    ...base,
    seq: 2,
    payload: {
      kind: 'tool.canvas-committed',
      toolCallId: 'tool',
      serverSequence: 8,
    },
  });
  return { stream, head, runtime, release };
}

it('gives a delayed workspace commit its full 1400 ms pulse after three seconds of waiting', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const h = commitScenario();
  expect(h.runtime.getSnapshot()).toEqual([]);
  expect(h.runtime.hasActivity()).toBe(true);
  vi.advanceTimersByTime(3_000);
  expect(h.runtime.getSnapshot()).toEqual([]);
  h.head.publishApplied({
    generation: 1,
    serverSequence: 8,
    stateHash: `sha256:${'a'.repeat(64)}`,
  });
  expect(h.runtime.getSnapshot()).toMatchObject([
    { phase: 'settled', expiresAtMs: 4_400 },
  ]);
  vi.advanceTimersByTime(1_399);
  expect(h.runtime.getSnapshot()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(h.runtime.getSnapshot()).toEqual([]);
  expect(h.runtime.hasActivity()).toBe(false);
  h.release();
});

it('closes an unpublished-head wait at its bound without falsely displaying completion', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const h = commitScenario();
  vi.advanceTimersByTime(AGENT_CANVAS_COMMIT_WAIT_MS - 1);
  expect(h.runtime.hasActivity()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(h.runtime.getSnapshot()).toEqual([]);
  expect(h.runtime.hasActivity()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  h.head.publishApplied({
    generation: 1,
    serverSequence: 8,
    stateHash: `sha256:${'a'.repeat(64)}`,
  });
  expect(h.runtime.getSnapshot()).toEqual([]);
  h.release();
});

it('keeps the removing outline alive until the deletion is applied and then settles', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const h = commitScenario('remove');
  vi.advanceTimersByTime(3_000);
  expect(h.runtime.getSnapshot()).toMatchObject([
    { phase: 'awaiting-commit', operation: 'remove', expiresAtMs: null },
  ]);
  h.head.publishApplied({
    generation: 1,
    serverSequence: 8,
    stateHash: `sha256:${'a'.repeat(64)}`,
  });
  expect(h.runtime.getSnapshot()).toMatchObject([
    { phase: 'settled', expiresAtMs: 4_400 },
  ]);
  h.release();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['edit', 'remove'] as const)(
  'preserves a received %s commit across reconnect until the workspace catches up',
  (operation) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const h = commitScenario(operation);
    const { readyAtMs: _ready, ...snapshot } =
      h.stream.registry.getSnapshot('session');
    h.stream.setSnapshot({ ...snapshot, connection: 'reconnecting' });
    expect(h.runtime.hasActivity()).toBe(true);
    expect(h.runtime.getSnapshot()).toHaveLength(
      operation === 'remove' ? 1 : 0,
    );
    vi.advanceTimersByTime(3_000);
    h.head.publishApplied({
      generation: 1,
      serverSequence: 8,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    expect(h.runtime.getSnapshot()).toHaveLength(
      operation === 'remove' ? 1 : 0,
    );
    h.stream.ready();
    expect(h.runtime.getSnapshot()).toMatchObject([
      { phase: 'settled', expiresAtMs: 4_400 },
    ]);
    vi.advanceTimersByTime(1_399);
    expect(h.runtime.getSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(h.runtime.hasActivity()).toBe(false);
    h.release();
  },
);

it('expires a received removal commit during a reconnect that never becomes ready', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const h = commitScenario('remove');
  const { readyAtMs: _ready, ...snapshot } =
    h.stream.registry.getSnapshot('session');
  h.stream.setSnapshot({ ...snapshot, connection: 'reconnecting' });
  expect(h.runtime.getSnapshot()).toHaveLength(1);
  vi.advanceTimersByTime(AGENT_CANVAS_COMMIT_WAIT_MS);
  expect(h.runtime.getSnapshot()).toEqual([]);
  expect(h.runtime.hasActivity()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  h.stream.ready();
  expect(h.runtime.getSnapshot()).toEqual([]);
  h.release();
});

it('freezes working regions during reconnect replay, then reconciles the currently open scopes at ready', () => {
  const stream = source();
  const runtime = createAgentCanvasRuntime({
    timelines: stream.registry,
    sessionId: 'session',
    pageId: 'page',
  });
  const release = runtime.subscribe(() => {});
  stream.ready();
  const base = { turnId: 'turn', sessionPath: [], createdAt: '2026-01-01' };
  stream.deliver({
    ...base,
    seq: 1,
    payload: {
      kind: 'tool.canvas-targets',
      toolCallId: 'first',
      targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['first'] }],
    },
  });
  const frozen = runtime.getSnapshot();
  const { readyAtMs: _ready, ...snapshot } =
    stream.registry.getSnapshot('session');
  stream.setSnapshot({ ...snapshot, connection: 'reconnecting' });
  expect(runtime.getSnapshot()).toEqual(frozen);
  stream.deliver({
    ...base,
    seq: 2,
    payload: {
      kind: 'tool.canvas-targets',
      toolCallId: 'second',
      targets: [{ operation: 'read', pageId: 'page', nodeIds: ['second'] }],
    },
  });
  stream.deliver({
    ...base,
    seq: 3,
    payload: {
      kind: 'tool.completed',
      toolCallId: 'first',
      name: 'edit',
      subject: null,
      count: 1,
      changedIds: ['first'],
      lint: null,
    },
  });
  expect(runtime.getSnapshot()).toEqual(frozen);
  stream.ready();
  expect(runtime.getSnapshot()).toMatchObject([
    { nodeIds: ['second'], phase: 'working' },
  ]);
  release();
});

it('never retains activity for a fresh subscriber to an already permanently closed shared stream', () => {
  vi.useFakeTimers();
  const stream = source();
  stream.setSnapshot({
    ...EMPTY_AGENT_TIMELINE_SNAPSHOT,
    connection: 'closed',
    timeline: { lastSeq: 5, turns: [] },
    activeCanvasTargets: [
      {
        seq: 5,
        turnId: 'turn',
        sessionPath: [],
        createdAt: '2026-01-01',
        payload: {
          kind: 'tool.canvas-targets',
          toolCallId: 'tool',
          targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['hero'] }],
        },
      },
    ],
  });
  const runtime = createAgentCanvasRuntime({
    timelines: stream.registry,
    sessionId: 'session',
    pageId: 'page',
  });
  const release = runtime.subscribe(() => {});
  expect(runtime.getSnapshot()).toEqual([]);
  expect(runtime.hasActivity()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  release();
  expect(stream.events.size).toBe(0);
  expect(stream.snapshots.size).toBe(0);
});

it('suspends frozen working regions after retries are exhausted and restores confirmed scopes after Retry', () => {
  const stream = source();
  const runtime = createAgentCanvasRuntime({
    timelines: stream.registry,
    sessionId: 'session',
    pageId: 'page',
  });
  const release = runtime.subscribe(() => undefined);
  stream.ready();
  stream.deliver({
    seq: 1,
    turnId: 'turn',
    sessionPath: [],
    createdAt: new Date().toISOString(),
    payload: {
      kind: 'tool.canvas-targets',
      toolCallId: 'edit',
      targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['frame'] }],
    },
  });
  expect(runtime.getSnapshot()).toHaveLength(1);
  const { readyAtMs: _ready, ...snapshot } =
    stream.registry.getSnapshot('session');
  stream.setSnapshot({ ...snapshot, connection: 'reconnecting' });
  expect(runtime.getSnapshot()).toHaveLength(1);
  stream.setSnapshot({ ...snapshot, connection: 'lost' });
  expect(runtime.getSnapshot()).toEqual([]);
  expect(
    stream.registry.getSnapshot('session').activeCanvasTargets,
  ).toHaveLength(1);
  stream.ready();
  expect(runtime.getSnapshot()).toMatchObject([
    { nodeIds: ['frame'], phase: 'working' },
  ]);
  release();
});
