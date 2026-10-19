import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import { createMcpCanvasActivityBridge } from '@/features/mcp-host/application/mcpCanvasActivity';

it('keeps MCP connections independent of agent turns and joins commits only to the exact applied row', () => {
  const store = createAgentCanvasActivityStore();
  store.notePending('agent', 'turn', ['hero'], 'page');
  store.ready('agent');
  const bridge = createMcpCanvasActivityBridge(store);
  const first = bridge.begin({
    connectionId: 'one',
    callId: 'call-1',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  const second = bridge.begin({
    connectionId: 'two',
    callId: 'call-2',
    pageId: 'other',
    nodeIds: ['other-frame'],
  });
  expect(store.getSnapshot().runs).toHaveLength(3);
  const receipt = {
    generation: 0,
    serverSequence: 1,
    stateHash: `sha256:${'a'.repeat(64)}`,
  };
  first.receive({
    kind: 'canvas.activity',
    activityId: 'call-1',
    operation: 'edit',
    phase: 'committed',
    pageId: 'page',
    nodeIds: ['hero'],
    createdIds: [],
    removedIds: [],
    receipt,
  });
  expect(store.getSnapshot().activities).toHaveLength(0);
  first.dispose();
  first.dispose();
  expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual([
    'turn',
    'call-2',
  ]);
  store.applied(receipt);
  expect(store.getSnapshot().activities).toHaveLength(1);
  second.dispose();
  expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual(['turn']);
  const third = bridge.begin({
    connectionId: 'one',
    callId: 'call-3',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  third.receive({
    kind: 'canvas.activity',
    activityId: 'call-3',
    operation: 'read',
    phase: 'started',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  expect(
    store.getSnapshot().activities.some((a) => a.activityId === 'call-3'),
  ).toBe(true);
  bridge.disconnect('one');
  expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual(['turn']);
  const resumed = bridge.begin({
    connectionId: 'one',
    callId: 'call-4',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  resumed.receive({
    kind: 'canvas.activity',
    activityId: 'call-4',
    operation: 'read',
    phase: 'started',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  expect(
    store.getSnapshot().activities.some((a) => a.activityId === 'call-4'),
  ).toBe(true);
  bridge.dispose();
  expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual(['turn']);
  store.dispose();
});

it('retains ongoing work after calls and clears only the finishing or disconnected owner', () => {
  const store = createAgentCanvasActivityStore();
  const bridge = createMcpCanvasActivityBridge(store);
  const first = bridge.begin({
    connectionId: 'one',
    callId: 'call',
    pageId: 'page',
    nodeIds: ['hero'],
  });
  bridge.setWork('one', {
    generation: 'first',
    revision: 1,
    pages: [{ pageId: 'page', nodeIds: ['hero', 'footer'] }],
  });
  first.dispose();
  bridge.setWork('two', {
    generation: 'second',
    revision: 1,
    pages: [{ pageId: 'page', nodeIds: ['hero'] }],
  });
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([
    ['hero', 'footer'],
    ['hero'],
  ]);
  bridge.setWork('one', {
    generation: 'first',
    revision: 2,
    pages: [{ pageId: 'page', nodeIds: ['footer'] }],
  });
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([
    ['footer'],
    ['hero'],
  ]);
  bridge.setWork('one', { generation: 'first', revision: 3, pages: [] });
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([['hero']]);
  bridge.disconnect('one');
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([['hero']]);
  bridge.disconnect('two');
  expect(store.getSnapshot().runs).toEqual([]);
  bridge.dispose();
  store.dispose();
});

it('ignores late snapshots from old revisions and retired server sessions', () => {
  const store = createAgentCanvasActivityStore();
  const bridge = createMcpCanvasActivityBridge(store);
  const send = (generation: string, revision: number, nodeIds: string[]) =>
    bridge.setWork('one', {
      generation,
      revision,
      pages: [{ pageId: 'page', nodeIds }],
    });
  send('old', 2, ['hero']);
  send('old', 1, ['stale']);
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([['hero']]);
  send('new', 1, ['footer']);
  send('old', 9, ['stale']);
  expect(store.getSnapshot().runs.map((r) => r.frameIds)).toEqual([['footer']]);
  bridge.dispose();
  store.dispose();
});

it('does not evict ongoing work when independent owners have more than 128 active pages', () => {
  const store = createAgentCanvasActivityStore();
  const bridge = createMcpCanvasActivityBridge(store);
  const pages = Array.from({ length: 80 }, (_, i) => ({
    pageId: `page-${i}`,
    nodeIds: [`frame-${i}`],
  }));
  bridge.setWork('one', { generation: 'one', revision: 1, pages });
  bridge.setWork('two', { generation: 'two', revision: 1, pages });
  const call = bridge.begin({
    connectionId: 'one',
    callId: 'reading',
    pageId: 'page-0',
    nodeIds: ['frame-0'],
  });
  call.dispose();
  expect(store.getSnapshot().runs).toHaveLength(160);
  bridge.setWork('one', { generation: 'one', revision: 2, pages: [] });
  expect(store.getSnapshot().runs).toHaveLength(80);
  bridge.dispose();
  expect(store.getSnapshot().runs).toEqual([]);
  store.dispose();
});

describe('MCP presentation inactivity', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function fixture() {
    const store = createAgentCanvasActivityStore();
    const bridge = createMcpCanvasActivityBridge(store);
    const call = (connectionId: string, callId: string) =>
      bridge.begin({
        connectionId,
        callId,
        pageId: 'page',
        nodeIds: ['hero'],
      });
    const work = (connectionId: string, revision: number) =>
      bridge.setWork(connectionId, {
        generation: connectionId,
        revision,
        pages: [{ pageId: 'page', nodeIds: ['hero'] }],
      });
    return {
      store,
      bridge,
      call,
      work,
      dispose() {
        bridge.dispose();
        store.dispose();
      },
    };
  }

  it('hides external work after exactly 40 seconds without ending internal agent turns', () => {
    const f = fixture();
    try {
      f.store.notePending('internal', 'internal-turn', ['hero'], 'page');
      f.store.ready('internal');
      const call = f.call('external', 'first');
      f.work('external', 1);
      call.dispose();
      vi.advanceTimersByTime(39_999);
      expect(f.store.getSnapshot().runs).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(f.store.getSnapshot().runs.map((r) => r.turnId)).toEqual([
        'internal-turn',
      ]);
    } finally {
      f.dispose();
    }
  });

  it('resets only the calling connection, including calls that show no activity such as guide', () => {
    const f = fixture();
    try {
      f.call('first', 'a').dispose();
      f.work('first', 1);
      f.call('second', 'b').dispose();
      f.work('second', 1);
      vi.advanceTimersByTime(30_000);
      f.bridge.noteCall('first');
      vi.advanceTimersByTime(10_000);
      expect(f.store.getSnapshot().runs).toHaveLength(1);
      vi.advanceTimersByTime(29_999);
      expect(f.store.getSnapshot().runs).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(f.store.getSnapshot().runs).toEqual([]);
    } finally {
      f.dispose();
    }
  });

  it('ignores late responses after expiry and resumes on a new MCP call', () => {
    const f = fixture();
    try {
      const old = f.call('external', 'old');
      f.work('external', 1);
      vi.advanceTimersByTime(30_000);
      f.work('external', 2);
      vi.advanceTimersByTime(10_000);
      expect(f.store.getSnapshot().runs).toEqual([]);
      f.work('external', 3);
      old.receive({
        kind: 'canvas.activity',
        activityId: 'old',
        operation: 'read',
        phase: 'started',
        pageId: 'page',
        nodeIds: ['hero'],
      });
      expect(f.store.getSnapshot().runs).toEqual([]);
      expect(f.store.getSnapshot().activities).toEqual([]);
      const next = f.call('external', 'new');
      f.work('external', 4);
      next.dispose();
      old.dispose();
      expect(f.store.getSnapshot().runs).toHaveLength(1);
      vi.advanceTimersByTime(40_000);
      expect(f.store.getSnapshot().runs).toEqual([]);
    } finally {
      f.dispose();
    }
  });

  it('clears timers on disconnect and host disposal', () => {
    const f = fixture();
    f.call('first', 'a');
    f.call('second', 'b');
    expect(vi.getTimerCount()).toBe(2);
    f.bridge.disconnect('first');
    expect(vi.getTimerCount()).toBe(1);
    f.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(40_000);
    expect(f.store.getSnapshot().runs).toEqual([]);
  });
});
