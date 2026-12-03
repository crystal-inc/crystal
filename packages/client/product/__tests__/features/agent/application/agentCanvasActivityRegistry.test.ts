import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentSessionSummary,
  AgentSessionStreamItem,
} from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createAgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { createAgentCanvasActivityRegistry } from '@/features/agent/application/agentCanvasActivityRegistry';
import {
  AGENT_TURN_LANDING_GRACE_MS,
  beginAgentTurnWrite,
} from '@/features/editor/core/workspace/agentTurnHistory';
import { createTestNode } from '@repo/engine/testing';

const summary = (
  id: string,
  status: 'running' | 'completed',
): AgentSessionSummary => ({
  sessionId: id,
  documentId: 'activity-registry',
  model: { id: 'test', executionLocation: 'crystal' },
  title: null,
  lastTurn: { turnId: `t-${id}`, status },
  createdAt: '2026-10-14T00:00:00Z',
});
afterEach(() => vi.useRealTimers());
describe('canvas document activity ownership', () => {
  it('takes a turn whose Undo turn landed out of the user’s history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'activity-registry' });
    let undo!: () => void;
    const undone = new Promise<void>((resolve) => (undo = resolve));
    const base = { turnId: 't-active', sessionPath: [], createdAt: '2026-10-14T00:00:00Z' };
    const timelines = createAgentTimelineRegistry({
      graceMs: 0,
      open: () => async (_since, signal) =>
        (async function* (): AsyncIterable<AgentSessionStreamItem> {
          yield { ...base, seq: 1, payload: { kind: 'turn.started', ordinal: 1 } };
          yield { ...base, seq: 2, payload: { kind: 'turn.completed' } };
          yield { kind: 'caught-up', seq: 2 };
          await undone;
          yield {
            ...base,
            seq: 3,
            payload: { kind: 'turn.undone', result: 'undone', reverted: 1, skipped: 0 },
          };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    });
    const registry = createAgentCanvasActivityRegistry({
      timelines,
      observeSessions: (_id, notify) => {
        notify([summary('active', 'running')]);
        return () => {};
      },
    });
    const lease = registry.acquire(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const write = beginAgentTurnWrite(doc, 't-active');
    doc.ydoc.transact(
      () => graph.addNode({ ...createTestNode('rect'), id: 'agent-node' }),
      write.origin,
    );
    write.end();
    await vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(1), {
      timeout: AGENT_TURN_LANDING_GRACE_MS * 4,
    });
    undo();
    await vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(0));
    lease.release();
    registry.dispose();
    timelines.dispose();
    await doc.destroy();
  });

  it('holds an observed turn’s writes out of undo until its log says it ended', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'activity-registry' });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const event = (seq: number, kind: 'turn.started' | 'turn.completed') => ({
      seq,
      turnId: 't-active',
      sessionPath: [],
      createdAt: '2026-10-14T00:00:00Z',
      payload:
        kind === 'turn.started'
          ? { kind, ordinal: 1 }
          : ({ kind } as const),
    });
    const timelines = createAgentTimelineRegistry({
      graceMs: 0,
      open: () => async (_since, signal) =>
        (async function* (): AsyncIterable<AgentSessionStreamItem> {
          yield event(1, 'turn.started');
          yield { kind: 'caught-up', seq: 1 };
          await finished;
          yield event(2, 'turn.completed');
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    });
    const registry = createAgentCanvasActivityRegistry({
      timelines,
      observeSessions: (_id, notify) => {
        notify([summary('active', 'running')]);
        return () => {};
      },
    });
    const lease = registry.acquire(doc);
    await vi.waitFor(() => expect(lease.store.getSnapshot().runs).toHaveLength(1));
    const graph = doc.getPages()[0]!.sceneGraph;
    const write = beginAgentTurnWrite(doc, 't-active');
    doc.ydoc.transact(
      () => graph.addNode({ ...createTestNode('rect'), id: 'agent-node' }),
      write.origin,
    );
    write.end();
    expect(doc.undo.undoEntries()).toHaveLength(0);
    finish();
    await vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(1), {
      timeout: AGENT_TURN_LANDING_GRACE_MS * 4,
    });
    await doc.undo.undoAsync();
    expect(graph.getNode('agent-node')).toBeUndefined();
    lease.release();
    registry.dispose();
    timelines.dispose();
    await doc.destroy();
  });

  it('observes only active chats, shares a stream across views, and releases after the last view', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'activity-registry',
    });
    const opened: string[] = [];
    const aborted: string[] = [];
    const timelines = createAgentTimelineRegistry({
      graceMs: 0,
      open: (id) => async (_since, signal) =>
        (async function* (): AsyncIterable<AgentSessionStreamItem> {
          opened.push(id);
          yield {
            seq: 1,
            turnId: `t-${id}`,
            sessionPath: [],
            createdAt: '2026-10-14T00:00:00Z',
            payload: { kind: 'turn.started', ordinal: 1 },
          };
          yield { kind: 'caught-up', seq: 1 };
          await new Promise<void>((resolve) =>
            signal.addEventListener(
              'abort',
              () => {
                aborted.push(id);
                resolve();
              },
              { once: true },
            ),
          );
        })(),
    });
    const listSessions = vi.fn(async () => [
      summary('active', 'running'),
      summary('old', 'completed'),
    ]);
    const registry = createAgentCanvasActivityRegistry({
      timelines,
      observeSessions: (_id, notify) => {
        void listSessions().then(notify);
        return () => {};
      },
    });
    const a = registry.acquire(doc);
    const b = registry.acquire(doc);
    expect(a.store).toBe(b.store);
    await vi.waitFor(() => expect(a.store.getSnapshot().runs).toHaveLength(1));
    expect(opened).toEqual(['active']);
    expect(listSessions).toHaveBeenCalledTimes(1);
    a.release();
    expect(aborted).toEqual([]);
    expect(b.store.getSnapshot().runs).toHaveLength(1);
    b.release();
    await vi.waitFor(() => expect(aborted).toEqual(['active']));
    registry.dispose();
    timelines.dispose();
    await doc.destroy();
  });
  describe('a turn whose end never reaches this client', () => {
    type Started = { seq: number; turnId: string };
    /** A session log that carries `started`, then stays open. */
    const logOf = (started: readonly Started[], gate: Promise<void> = Promise.resolve()) =>
      createAgentTimelineRegistry({
        graceMs: 0,
        open: () => async (_since, signal) =>
          (async function* (): AsyncIterable<AgentSessionStreamItem> {
            await gate;
            for (const { seq, turnId } of started)
              yield {
                seq,
                turnId,
                sessionPath: [],
                createdAt: '2026-10-14T00:00:00Z',
                payload: { kind: 'turn.started', ordinal: seq },
              };
            yield { kind: 'caught-up', seq: started.at(-1)?.seq ?? 0 };
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          })(),
      });
    const writeTurn = (doc: WorkspaceDoc, turnId: string, id: string) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      const write = beginAgentTurnWrite(doc, turnId);
      doc.ydoc.transact(() => graph.addNode({ ...createTestNode('rect'), id }), write.origin);
      write.end();
    };
    const settle = () =>
      new Promise((resolve) => setTimeout(resolve, AGENT_TURN_LANDING_GRACE_MS * 2));

    it('lands a turn its session log started a later turn after', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'activity-registry' });
      let next!: () => void;
      const later = new Promise<void>((resolve) => (next = resolve));
      const timelines = createAgentTimelineRegistry({
        graceMs: 0,
        open: () => async (_since, signal) =>
          (async function* (): AsyncIterable<AgentSessionStreamItem> {
            const base = { sessionPath: [], createdAt: '2026-10-14T00:00:00Z' };
            yield { ...base, seq: 1, turnId: 't-1', payload: { kind: 'turn.started', ordinal: 1 } };
            yield { kind: 'caught-up', seq: 1 };
            await later;
            yield { ...base, seq: 2, turnId: 't-2', payload: { kind: 'turn.started', ordinal: 2 } };
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          })(),
      });
      const registry = createAgentCanvasActivityRegistry({
        timelines,
        observeSessions: (_id, notify) => {
          notify([{ ...summary('active', 'running'), lastTurn: { turnId: 't-1', status: 'running' } }]);
          return () => {};
        },
      });
      const lease = registry.acquire(doc);
      await vi.waitFor(() => expect(lease.store.getSnapshot().runs).toHaveLength(1));
      writeTurn(doc, 't-1', 'agent-node');
      await settle();
      expect(doc.undo.undoEntries()).toHaveLength(0);
      next();
      await vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(1), {
        timeout: AGENT_TURN_LANDING_GRACE_MS * 4,
      });
      lease.release();
      registry.dispose();
      timelines.dispose();
      await doc.destroy();
    });

    it('still ends a turn a listing called ended while its log said it ran', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'activity-registry' });
      let next!: () => void;
      const later = new Promise<void>((resolve) => (next = resolve));
      const timelines = createAgentTimelineRegistry({
        graceMs: 0,
        open: () => async (_since, signal) =>
          (async function* (): AsyncIterable<AgentSessionStreamItem> {
            const base = { sessionPath: [], createdAt: '2026-10-14T00:00:00Z' };
            yield { ...base, seq: 1, turnId: 't-1', payload: { kind: 'turn.started', ordinal: 1 } };
            yield { kind: 'caught-up', seq: 1 };
            await later;
            // Its end never reaches the log; the session moves on to the next turn.
            yield { ...base, seq: 2, turnId: 't-2', payload: { kind: 'turn.started', ordinal: 2 } };
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          })(),
      });
      let notify!: (sessions: readonly AgentSessionSummary[]) => void;
      const registry = createAgentCanvasActivityRegistry({
        timelines,
        observeSessions: (_id, report) => {
          notify = report;
          report([{ ...summary('active', 'running'), lastTurn: { turnId: 't-1', status: 'running' } }]);
          return () => {};
        },
      });
      const lease = registry.acquire(doc);
      await vi.waitFor(() => expect(lease.store.getSnapshot().runs).toHaveLength(1));
      writeTurn(doc, 't-1', 'agent-node');
      // A listing polled ahead of the log: the log still decides, so the turn stays held.
      notify([{ ...summary('active', 'completed'), lastTurn: { turnId: 't-1', status: 'completed' } }]);
      await settle();
      expect(doc.undo.undoEntries()).toHaveLength(0);
      next();
      await vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(1), {
        timeout: AGENT_TURN_LANDING_GRACE_MS * 4,
      });
      lease.release();
      registry.dispose();
      timelines.dispose();
      await doc.destroy();
    });

    it('keeps a new turn held while a stale listing still names the previous one', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'activity-registry' });
      // The log replays the previous turn's start after the new turn was noted.
      let replay!: () => void;
      const replayed = new Promise<void>((resolve) => (replay = resolve));
      const timelines = logOf([{ seq: 1, turnId: 't-0' }], replayed);
      let notify!: (sessions: readonly AgentSessionSummary[]) => void;
      const registry = createAgentCanvasActivityRegistry({
        timelines,
        observeSessions: (_id, report) => {
          notify = report;
          return () => {};
        },
      });
      const lease = registry.acquire(doc);
      registry.notePending('activity-registry', 'active', 't-1', []);
      writeTurn(doc, 't-1', 'agent-node');
      // Refetched before the server lists the new turn.
      notify([{ ...summary('active', 'completed'), lastTurn: { turnId: 't-0', status: 'completed' } }]);
      replay();
      await settle();
      expect(doc.undo.undoEntries()).toHaveLength(0);
      lease.release();
      registry.dispose();
      timelines.dispose();
      await doc.destroy();
    });
  });

  it('ignores session discovery that completes after document release', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'activity-registry',
    });
    let resolve:
      | ((sessions: readonly AgentSessionSummary[]) => void)
      | undefined;
    const open = vi.fn(() => async () => {
      throw new Error('must not open');
    });
    const timelines = createAgentTimelineRegistry({ open });
    const registry = createAgentCanvasActivityRegistry({
      timelines,
      observeSessions: (_id, notify) => {
        void new Promise<readonly AgentSessionSummary[]>((r) => {
          resolve = r;
        }).then(notify);
        return () => {};
      },
    });
    const lease = registry.acquire(doc);
    lease.release();
    resolve!([summary('active', 'running')]);
    await Promise.resolve();
    await Promise.resolve();
    expect(open).not.toHaveBeenCalled();
    expect(lease.store.getSnapshot().runs).toEqual([]);
    registry.dispose();
    timelines.dispose();
    await doc.destroy();
  });
});

it('releases retired timeline readers and reattaches the same active chat after metadata reset', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'activity-registry-reset',
  });
  const opened: string[] = [];
  const timelines = createAgentTimelineRegistry({
    graceMs: 0,
    open: (id) => async (_since, signal) =>
      (async function* (): AsyncIterable<AgentSessionStreamItem> {
        opened.push(id);
        yield {
          seq: 1,
          turnId: 't-active',
          sessionPath: [],
          createdAt: '2026-11-05T00:00:00Z',
          payload: { kind: 'turn.started', ordinal: 1 },
        };
        yield { kind: 'caught-up', seq: 1 };
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })(),
  });
  let notify!: (sessions: readonly AgentSessionSummary[] | undefined) => void;
  const registry = createAgentCanvasActivityRegistry({
    timelines,
    observeSessions: (_id, onChange) => {
      notify = onChange;
      return () => {};
    },
  });
  const lease = registry.acquire(doc);
  try {
    notify([summary('active', 'running')]);
    await vi.waitFor(() =>
      expect(lease.store.getSnapshot().runs).toHaveLength(1),
    );
    timelines.dispose();
    notify(undefined);
    expect(lease.store.getSnapshot().runs).toEqual([]);
    notify([summary('active', 'running')]);
    await vi.waitFor(() => expect(opened).toEqual(['active', 'active']));
    await vi.waitFor(() =>
      expect(lease.store.getSnapshot().runs).toHaveLength(1),
    );
  } finally {
    lease.release();
    registry.dispose();
    timelines.dispose();
    await doc.destroy();
  }
});
