import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import type { LocalAgentHost, LocalAgentUpdate } from '@/platform';
import {
  attachLocalAgentDocument,
  LOCAL_AGENT_ORIGIN,
} from '@/features/agent/local/localAgentDocumentBridge';

import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import {
  AGENT_TURN_LANDING_GRACE_MS,
  attachAgentTurnLifecycle,
  reportAgentTurn,
} from '@/features/editor/core/workspace/agentTurnHistory';
import { workspaceWritesLanded } from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';

type Listener = (update: LocalAgentUpdate) => void;

/**
 * A helper over a real Yjs replica: `syncDocument` answers NOT_OPEN until a replica is open,
 * and otherwise streams what the editor lacks to the listener, as the helper does.
 */
function fakeHost() {
  let listener: Listener | undefined;
  const calls: string[] = [];
  let replica: Y.Doc | null = null;
  const notOpen = () => Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), { code: 'NOT_OPEN' });
  const host = {
    bindPrincipal: vi.fn(async () => {}),
    fetch: vi.fn(),
    openDocument: vi.fn(async (id: string, snapshot: Uint8Array) => {
      calls.push(`open:${id}`);
      replica = new Y.Doc();
      Y.applyUpdate(replica, snapshot);
    }),
    pushEditorUpdate: vi.fn(async (id: string, update: Uint8Array) => {
      calls.push(`push:${id}`);
      if (!replica) throw notOpen();
      Y.applyUpdate(replica, update);
    }),
    syncDocument: vi.fn(async (id: string, stateVector: Uint8Array) => {
      calls.push(`sync:${id}`);
      if (!replica) throw notOpen();
      const missing = Y.encodeStateAsUpdate(replica, stateVector);
      if (missing.byteLength > 2) listener?.({ kind: 'update', documentId: id, update: missing });
      return Y.encodeStateVector(replica);
    }),
    closeDocument: vi.fn(async (id: string) => {
      calls.push(`close:${id}`);
      replica = null;
    }),
    subscribeAgentUpdates: vi.fn((l: Listener) => {
      listener = l;
      return () => {
        listener = undefined;
      };
    }),
    handleEditorRequests: vi.fn(() => () => undefined),
  } satisfies LocalAgentHost;
  return {
    host: host as LocalAgentHost & typeof host,
    calls,
    emit: (u: LocalAgentUpdate) => listener?.(u),
    listening: () => listener !== undefined,
    replica: () => replica,
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let doc: WorkspaceDoc;
beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'doc-1' });
});
afterEach(() => {
  vi.useRealTimers();
});

function addRect(target: WorkspaceDoc, origin?: unknown) {
  const page = target.getPages()[0]!;
  target.ydoc.transact(() => {
    page.sceneGraph.addNode({ ...createTestNode('rect'), id: crypto.randomUUID() });
  }, origin);
}

/** A foreign replica's update that adds a node, as the helper would send. */
function agentUpdate(): Uint8Array {
  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc.ydoc));
  let captured!: Uint8Array;
  replica.on('update', (u: Uint8Array) => (captured = u));
  replica.getMap('agent-probe').set('k', 1);
  return captured;
}

it('opens the helper replica with the current snapshot when the helper holds none', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  expect(f.host.openDocument).toHaveBeenCalledTimes(1);
  const [id, snapshot] = f.host.openDocument.mock.calls[0] as unknown as [
    string,
    Uint8Array,
  ];
  expect(id).toBe(doc.id);
  const replica = new Y.Doc();
  Y.applyUpdate(replica, snapshot);
  expect(Y.encodeStateVector(replica)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('forwards a user edit once, after the open', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  addRect(doc);
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`, `push:${doc.id}`]);
  expect(Y.encodeStateVector(f.replica()!)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('observes one live write around apply and settles recovery silently', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  const observed: unknown[] = [];
  const stop = subscribeWorkspaceCanonicalActivity(doc, (event) => {
    observed.push([event.phase, doc.ydoc.getMap('agent-probe').get('k'), event.serverSequence]);
  });
  try {
    await flush();
    const change = {
      kind: 'update' as const,
      documentId: doc.id,
      update: agentUpdate(),
      commit: {
        generation: 0,
        serverSequence: 1,
        stateHash: 'sha256:' + '0'.repeat(64),
        author: { kind: 'agent' as const, runId: 'turn', onBehalfOf: 'user' },
      },
    };
    f.emit(change);
    f.emit(change);
    const recovery = new Y.Doc();
    try {
      recovery.getMap('agent-probe').set('recovered', true);
      f.emit({ kind: 'update', documentId: doc.id, update: Y.encodeStateAsUpdate(recovery) });
    } finally {
      recovery.destroy();
    }
    expect(doc.ydoc.getMap('agent-probe').get('recovered')).toBe(true);
    expect(observed).toEqual([['before', undefined, 1], ['applied', 1, 1]]);
  } finally {
    stop();
    await detach();
  }
});

it('lands a turn’s writes as one undo step once it ends, never echoing them back', async () => {
  const graph = doc.getPages()[0]!.sceneGraph;
  const f = fakeHost();
  const release = attachAgentTurnLifecycle(doc);
  reportAgentTurn(doc, 'turn', 'running', 'live');
  const detach = attachLocalAgentDocument(doc, f.host);
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'writer' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  try {
    await flush();
    const pushed = f.host.pushEditorUpdate.mock.calls.length;
    const entries = doc.undo.undoEntries().length;
    const writerGraph = writer.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const emit = (sequence: number, id: string) => {
      const before = Y.encodeStateVector(writer.ydoc);
      writerGraph.addNode({ ...createTestNode('rect'), id });
      f.emit({
        kind: 'update',
        documentId: doc.id,
        update: Y.encodeStateAsUpdate(writer.ydoc, before),
        commit: {
          generation: 0,
          serverSequence: sequence,
          stateHash: 'sha256:' + '0'.repeat(64),
          author: { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
        },
      });
    };
    emit(1, 'first');
    emit(2, 'second');
    await flush();
    expect(graph.getNode('first')).toBeDefined();
    expect(graph.getNode('second')).toBeDefined();
    expect(doc.undo.undoEntries()).toHaveLength(entries);
    expect(f.host.pushEditorUpdate.mock.calls.length).toBe(pushed);

    reportAgentTurn(doc, 'turn', 'ended', 'live');
    await vi.waitFor(
      () => expect(doc.undo.undoEntries()).toHaveLength(entries + 1),
      { timeout: AGENT_TURN_LANDING_GRACE_MS * 4 },
    );
    await doc.undo.undoAsync();
    expect(graph.getNode('first')).toBeUndefined();
    expect(graph.getNode('second')).toBeUndefined();
  } finally {
    release();
    await detach();
    await writer.destroy();
  }
});

it('applies a write naming no turn untracked and never echoes it back', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  const label = doc.undo.peekUndoLabel();
  f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBe(1);
  expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
  expect(doc.undo.peekUndoLabel()).toBe(label);
});

it('integrates a large local agent deletion in parts and drains later writes before closing', async () => {
  const graph = doc.getPages()[0]!.sceneGraph;
  doc.ydoc.transact(() => {
    graph.addNode({ ...createTestNode('frame'), id: 'bulk' });
    for (let i = 0; i < 180; i++) {
      graph.addNode({ ...createTestNode('rect'), id: `bulk-${i}` }, 'bulk');
    }
  });
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'writer' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const phases: string[] = [];
  const stop = subscribeWorkspaceCanonicalActivity(doc, (event) => {
    phases.push(`${event.phase}:${event.serverSequence}`);
  });
  const counts: number[] = [];
  const unsubscribe = graph.subscribeAll(() => counts.push(graph.getAllNodes().size));
  const releaseCompaction = vi.fn(() => expect(graph.getNode('bulk')).toBeUndefined());
  const deferCompaction = vi.spyOn(doc, 'deferJournalCompaction').mockReturnValue(releaseCompaction);
  try {
    await flush();
    const writerGraph = writer.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const emit = (sequence: number, mutate: () => void) => {
      const before = Y.encodeStateVector(writer.ydoc);
      mutate();
      f.emit({
        kind: 'update',
        documentId: doc.id,
        update: Y.encodeStateAsUpdate(writer.ydoc, before),
        commit: {
          generation: 0,
          serverSequence: sequence,
          stateHash: 'sha256:' + '0'.repeat(64),
          author: { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
        },
      });
    };
    emit(1, () => writerGraph.removeNode('bulk'));
    emit(2, () => writer.ydoc.transact(() => {
      writerGraph.addNode({ ...createTestNode('rect'), id: 'after-bulk' });
    }));
    expect(writerGraph.getNode('after-bulk')).toBeDefined();
    expect(graph.getNode('bulk')).toBeDefined();
    expect(graph.getNode('after-bulk')).toBeUndefined();
    expect(workspaceWritesLanded(doc)).toBeDefined();
    expect(deferCompaction).toHaveBeenCalledOnce();
    expect(releaseCompaction).not.toHaveBeenCalled();
    await detach();
    expect(releaseCompaction).toHaveBeenCalledOnce();
    expect(phases).toEqual(['before:1', 'applied:1', 'before:2', 'applied:2']);
    expect(counts.some((count) => count > 0 && count < 180)).toBe(true);
    expect(graph.getNode('bulk')).toBeUndefined();
    expect(graph.getNode('after-bulk')).toBeDefined();
    expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    stop();
    await detach();
    await writer.destroy();
  }
});

it('ignores updates for other documents', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  f.emit({ kind: 'update', documentId: 'other', update: agentUpdate() });
  f.emit({ kind: 'resync', documentId: 'other' });
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBeUndefined();
  expect(f.host.closeDocument).not.toHaveBeenCalled();
});

it('a helper that still holds the replica is caught up, never replaced', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  // A second bridge for the same document finds the replica still open (a close that never
  // reached the helper): it syncs instead of replacing it.
  f.calls.length = 0;
  attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.calls[0]).toBe(`sync:${doc.id}`);
  expect(f.calls).not.toContain(`open:${doc.id}`);
});

it('resync catches up both ways: a lost agent write reaches the editor and editor edits reach the replica', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  // The agent wrote into the replica, but the write never reached the editor.
  f.replica()!.getMap('agent-probe').set('lost', 'agent write');
  f.calls.length = 0;
  f.emit({ kind: 'resync', documentId: doc.id });
  addRect(doc); // produced while the resync is pending
  await flush();
  expect(f.calls).not.toContain(`open:${doc.id}`);
  expect(f.calls).not.toContain(`close:${doc.id}`);
  expect(f.calls[0]).toBe(`sync:${doc.id}`);
  expect(doc.ydoc.getMap('agent-probe').get('lost')).toBe('agent write');
  expect(Y.encodeStateVector(f.replica()!)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('retries catch-up if a streamed update cannot be applied', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  const detach = attachLocalAgentDocument(doc, f.host, {
    onStatus: (status) => statuses.push(status),
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    f.replica()!.getMap('agent-probe').set('lost', true);
    f.host.syncDocument.mockImplementationOnce(async () => {
      f.emit({ kind: 'update', documentId: doc.id, update: new Uint8Array([0]) });
      return Y.encodeStateVector(f.replica()!);
    });
    f.emit({ kind: 'resync', documentId: doc.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(['in-sync', 'recovering']);
    await vi.advanceTimersByTimeAsync(250);
    expect(statuses).toEqual(['in-sync', 'recovering', 'in-sync']);
    expect(doc.ydoc.getMap('agent-probe').get('lost')).toBe(true);
  } finally {
    await detach();
  }
});

it('stays out of sync when a streamed update fails while the catch-up pushes', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  const detach = attachLocalAgentDocument(doc, f.host, {
    onStatus: (status) => statuses.push(status),
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    const unavailable = Object.assign(new Error('down'), { code: 'UNAVAILABLE' });
    f.host.pushEditorUpdate.mockImplementationOnce(async () => {
      throw unavailable;
    });
    addRect(doc);
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(['in-sync', 'recovering']);
    const push = f.host.pushEditorUpdate.getMockImplementation()!;
    f.host.pushEditorUpdate.mockImplementationOnce(async (...args) => {
      f.emit({ kind: 'update', documentId: doc.id, update: new Uint8Array([0]) });
      await Promise.resolve();
      return push(...args);
    });
    await vi.advanceTimersByTimeAsync(250);
    // The catch-up pushed, and the update that failed meanwhile keeps it out of sync.
    expect(f.host.pushEditorUpdate).toHaveBeenCalledTimes(2);
    expect(statuses).toEqual(['in-sync', 'recovering']);
  } finally {
    await detach();
  }
});

it('detach closes the document and unsubscribes', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  detach();
  await flush();
  expect(f.host.closeDocument).toHaveBeenCalledWith(doc.id, undefined);
  expect(f.listening()).toBe(false);
  f.calls.length = 0;
  addRect(doc);
  await flush();
  expect(f.calls).toEqual([]);
});

it('a burst of failing pushes pauses pushes and keeps one pending reopen until the helper recovers', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  attachLocalAgentDocument(doc, f.host, { onStatus: (s) => statuses.push(s) });
  await vi.advanceTimersByTimeAsync(0);
  f.host.pushEditorUpdate.mockRejectedValue(
    Object.assign(new Error('busy'), { code: 'UNAVAILABLE' }),
  );
  f.host.openDocument.mockClear();
  f.host.syncDocument.mockClear();
  f.host.syncDocument.mockRejectedValue(new Error('down'));
  for (let i = 0; i < 20; i++) addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  // only the first push reached the helper; the rest were paused
  expect(f.host.pushEditorUpdate.mock.calls.length).toBeLessThanOrEqual(1);
  expect(statuses.at(-1)).toBe('recovering');
  // recovery retries are sequential with growing delay, never concurrent, never given up
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const attempts = f.host.syncDocument.mock.calls.length;
  expect(attempts).toBeGreaterThan(6);
  const pushes = f.host.pushEditorUpdate.mock.calls.length;
  addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.host.pushEditorUpdate.mock.calls.length).toBe(pushes);
  // helper becomes available: the catch-up pushes what the replica lacks
  f.host.syncDocument.mockResolvedValue(new Uint8Array([0]));
  f.host.pushEditorUpdate.mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(statuses.at(-1)).toBe('in-sync');
  expect(f.host.openDocument).not.toHaveBeenCalled();
  const synced = f.host.syncDocument.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(f.host.syncDocument.mock.calls.length).toBe(synced);
  // pushing resumes
  addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.host.pushEditorUpdate.mock.calls.length).toBeGreaterThan(pushes);
});

it('TOO_LARGE is terminal: reported, no retries, no pushes', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  f.host.openDocument.mockRejectedValue(
    Object.assign(new Error('big'), { code: 'TOO_LARGE' }),
  );
  attachLocalAgentDocument(doc, f.host, { onStatus: (s) => statuses.push(s) });
  await vi.advanceTimersByTimeAsync(0);
  addRect(doc);
  f.emit({ kind: 'resync', documentId: doc.id });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(statuses).toEqual(['too-large']);
  expect(f.host.openDocument).toHaveBeenCalledTimes(1);
  expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
});

it('a catch-up the helper refuses as TOO_LARGE is terminal too', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  attachLocalAgentDocument(doc, f.host, { onStatus: (s) => statuses.push(s) });
  await vi.advanceTimersByTimeAsync(0);
  f.host.pushEditorUpdate.mockRejectedValue(
    Object.assign(new Error('big'), { code: 'TOO_LARGE' }),
  );
  addRect(doc);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(statuses).toEqual(['in-sync', 'too-large']);
});

it('a new attach opens only after the previous detach closed', async () => {
  const f = fakeHost();
  let releaseClose!: () => void;
  const close = f.host.closeDocument.getMockImplementation()!;
  f.host.closeDocument.mockImplementationOnce(
    (id: string) =>
      new Promise<void>((resolve) => {
        releaseClose = () => void close(id).then(resolve);
      }),
  );
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  detach();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  releaseClose();
  await flush();
  expect(f.calls).toEqual([
    `sync:${doc.id}`,
    `open:${doc.id}`,
    `close:${doc.id}`,
    `sync:${doc.id}`,
    `open:${doc.id}`,
  ]);
});

it('exports the agent origin', () => {
  expect(LOCAL_AGENT_ORIGIN).toEqual({ kind: 'agent' });
});

it('edits made while a push is in flight are merged into one push', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  const push = f.host.pushEditorUpdate.getMockImplementation()!;
  let release!: () => void;
  f.host.pushEditorUpdate.mockImplementationOnce(
    (id: string, update: Uint8Array) =>
      new Promise<void>((resolve) => {
        release = () => void push(id, update).then(resolve);
      }),
  );
  addRect(doc);
  await flush();
  for (let i = 0; i < 10; i++) addRect(doc); // a drag's worth of edits behind it
  await flush();
  release();
  await flush();
  expect(f.host.pushEditorUpdate).toHaveBeenCalledTimes(2);
  expect(Y.encodeStateVector(f.replica()!)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('detach drains queued editor pushes and accepted agent delivery before acknowledging close', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  let acknowledge!: () => void;
  f.host.closeDocument.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => { acknowledge = resolve; });
    f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
  });
  addRect(doc);
  const closing = detach();
  let closed = false;
  void Promise.resolve(closing).then(() => { closed = true; });
  await flush();
  expect(closed).toBe(false);
  expect(f.listening()).toBe(true);
  expect(f.host.pushEditorUpdate).toHaveBeenCalledTimes(1);
  addRect(doc);
  acknowledge();
  await closing;
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBe(1);
  expect(f.listening()).toBe(false);
  expect(f.host.pushEditorUpdate).toHaveBeenCalledTimes(1);
});

it('only the old document receives final accepted delivery and its detached callback cannot mutate the replacement', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  const oldListener = f.host.subscribeAgentUpdates.mock.calls[0]![0];
  let acknowledge!: () => void;
  f.host.closeDocument.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => { acknowledge = resolve; });
    f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
  });
  const closing = detach();
  const replacement = await WorkspaceTesting.open({ workspaceId: doc.id });
  const detachReplacement = attachLocalAgentDocument(replacement, f.host);
  await flush();
  expect(f.host.subscribeAgentUpdates).toHaveBeenCalledTimes(1);
  acknowledge();
  await closing;
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBe(1);
  expect(replacement.ydoc.getMap('agent-probe').get('k')).toBeUndefined();
  const late = new Y.Doc();
  late.getMap('late').set('value', true);
  oldListener({ kind: 'update', documentId: doc.id, update: Y.encodeStateAsUpdate(late) });
  expect(doc.ydoc.getMap('late').get('value')).toBeUndefined();
  expect(replacement.ydoc.getMap('late').get('value')).toBeUndefined();
  await detachReplacement();
});
