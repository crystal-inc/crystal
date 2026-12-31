import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AGENT_WRITE_ORIGIN, type WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import type { LocalAgentHost, LocalAgentUpdate } from '@/platform';
import { attachLocalAgentDocument } from '@/features/agent/local/localAgentDocumentBridge';

import { workspaceWritesLanded } from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

type Listener = (update: LocalAgentUpdate) => void;

/**
 * A helper over a real Yjs replica: `syncDocument` answers NOT_OPEN until a replica is open,
 * and otherwise streams what the editor lacks to the listener, as the helper does.
 */
function fakeHost() {
  let listener: Listener | undefined;
  const calls: string[] = [];
  let replica: Y.Doc | null = null;
  const notOpen = () =>
    Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), { code: 'NOT_OPEN' });
  const host = {
    bindPrincipal: vi.fn(async () => {}),
    fetch: vi.fn(),
    openDocument: vi.fn(
      async (
        id: string,
        snapshot: Uint8Array,
        _libraryId?: string,
        options?: Parameters<LocalAgentHost['openDocument']>[3],
      ) => {
        calls.push(`open:${id}`);
        replica = new Y.Doc();
        for (const record of [snapshot, ...(options?.updates ?? [])])
          Y.applyUpdate(replica, record);
      },
    ),
    pushEditorUpdate: vi.fn(async (id: string, update: Uint8Array) => {
      calls.push(`push:${id}`);
      if (!replica) throw notOpen();
      Y.applyUpdate(replica, update);
    }),
    syncDocument: vi.fn(async (id: string, stateVector: Uint8Array) => {
      calls.push(`sync:${id}`);
      if (!replica) throw notOpen();
      const missing = Y.encodeStateAsUpdate(replica, stateVector);
      if (missing.byteLength > 2)
        listener?.({ kind: 'update', documentId: id, update: missing });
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
    page.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: crypto.randomUUID(),
    });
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
      f.emit({
        kind: 'update',
        documentId: doc.id,
        update: new Uint8Array([0]),
      });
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
  const unsubscribe = graph.subscribeAll(() =>
    counts.push(graph.getAllNodes().size),
  );
  const releaseCompaction = vi.fn(() =>
    expect(graph.getNode('bulk')).toBeUndefined(),
  );
  const deferCompaction = vi
    .spyOn(doc, 'deferJournalCompaction')
    .mockReturnValue(releaseCompaction);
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
    emit(2, () =>
      writer.ydoc.transact(() => {
        writerGraph.addNode({ ...createTestNode('rect'), id: 'after-bulk' });
      }),
    );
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

it('rejects a reader waiting for a failed queued write and still drains later deliveries', async () => {
  const f = fakeHost();
  const statuses: string[] = [];
  const detach = attachLocalAgentDocument(doc, f.host, {
    onStatus: (status) => statuses.push(status),
  });
  const writer = new Y.Doc();
  try {
    await flush();
    const map = writer.getMap('agent-probe');
    writer.transact(() => {
      for (let i = 0; i < 160; i++) map.set(`key-${i}`, i);
    });
    f.emit({
      kind: 'update',
      documentId: doc.id,
      update: Y.encodeStateAsUpdate(writer),
      commit: {
        generation: 0,
        serverSequence: 1,
        stateHash: 'sha256:' + '0'.repeat(64),
        author: { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
      },
    });
    f.emit({ kind: 'update', documentId: doc.id, update: new Uint8Array([0]) });
    const landed = workspaceWritesLanded(doc);
    expect(landed).toBeDefined();
    const rejected = expect(landed).rejects.toThrow();
    const vector = Y.encodeStateVector(writer);
    map.set('after-failure', true);
    f.emit({
      kind: 'update',
      documentId: doc.id,
      update: Y.encodeStateAsUpdate(writer, vector),
    });
    await rejected;
    await detach();
    expect(statuses).toContain('recovering');
    expect(doc.ydoc.getMap('agent-probe').get('after-failure')).toBe(true);
  } finally {
    await detach();
    writer.destroy();
  }
});

it('opens the replica, forwards only its own edits, and detaches cleanly', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  expect(f.host.openDocument).toHaveBeenCalledTimes(1);
  const [id, snapshot] = f.host.openDocument.mock.calls[0] as unknown as [
    string,
    Uint8Array,
  ];
  expect(id).toBe(doc.id);
  const checked = new Y.Doc();
  try {
    Y.applyUpdate(checked, snapshot);
    expect(Y.encodeStateVector(checked)).toEqual(Y.encodeStateVector(doc.ydoc));
  } finally {
    checked.destroy();
  }

  f.emit({ kind: 'update', documentId: 'other', update: agentUpdate() });
  f.emit({ kind: 'resync', documentId: 'other' });
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBeUndefined();
  expect(f.host.closeDocument).not.toHaveBeenCalled();

  addRect(doc);
  await flush();
  expect(f.calls).toEqual([
    `sync:${doc.id}`,
    `open:${doc.id}`,
    `push:${doc.id}`,
  ]);
  expect(Y.encodeStateVector(f.replica()!)).toEqual(
    Y.encodeStateVector(doc.ydoc),
  );

  await detach();
  expect(f.host.closeDocument).toHaveBeenCalledWith(doc.id, undefined);
  expect(f.listening()).toBe(false);
  f.calls.length = 0;
  addRect(doc);
  await flush();
  expect(f.calls).toEqual([]);
});

it('observes one live write around apply and settles recovery silently', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  const observed: unknown[] = [];
  const stop = subscribeWorkspaceCanonicalActivity(doc, (event) => {
    observed.push([
      event.phase,
      doc.ydoc.getMap('agent-probe').get('k'),
      event.serverSequence,
    ]);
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
      f.emit({
        kind: 'update',
        documentId: doc.id,
        update: Y.encodeStateAsUpdate(recovery),
      });
    } finally {
      recovery.destroy();
    }
    expect(doc.ydoc.getMap('agent-probe').get('recovered')).toBe(true);
    expect(observed).toEqual([
      ['before', undefined, 1],
      ['applied', 1, 1],
    ]);
  } finally {
    stop();
    await detach();
  }
});

it('keeps new sections out of local Undo and preserves a pending user Redo', async () => {
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'writer' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  try {
    await flush();
    graph.addNode({ ...createTestNode('rect'), id: 'my-node' });
    const writerGraph = writer.getPage(page.id)!.sceneGraph;
    const emitSection = (sequence: number, id: string) => {
      const before = Y.encodeStateVector(writer.ydoc);
      writerGraph.addNode({ ...createTestNode('frame'), id });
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
    emitSection(1, 'first');
    await doc.undo.undoAsync();
    expect(graph.getNode('my-node')).toBeUndefined();
    expect(graph.getNode('first')).toBeDefined();
    expect(doc.undo.canUndo()).toBe(false);

    await flush();
    const pushes = f.host.pushEditorUpdate.mock.calls.length;
    emitSection(2, 'second');
    await flush();
    expect(f.host.pushEditorUpdate).toHaveBeenCalledTimes(pushes);
    expect(doc.undo.canRedo()).toBe(true);
    await doc.undo.redoAsync();
    for (const id of ['my-node', 'first', 'second'])
      expect(graph.getNode(id)).toBeDefined();

    const originalName = graph.getNode('second')!.name;
    await doc.atomic('Rename section', () => {
      graph.updateNode('second', { name: 'My title' });
    });
    await doc.undo.undoAsync();
    expect(graph.getNode('second')?.name).toBe(originalName);
    await doc.undo.redoAsync();
    expect(graph.getNode('second')?.name).toBe('My title');
  } finally {
    await detach();
    await writer.destroy();
  }
});

it('applies a write naming no turn untracked and never echoes it back', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  const label = doc.undo.peekUndoLabel();
  const origins: unknown[] = [];
  const observeOrigin = (_update: Uint8Array, origin: unknown) =>
    origins.push(origin);
  doc.ydoc.on('update', observeOrigin);
  try {
    f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
    await flush();
  } finally {
    doc.ydoc.off('update', observeOrigin);
  }
  expect(origins).toEqual([{ kind: 'agent' }]);
  expect(origins[0]).toBe(AGENT_WRITE_ORIGIN);
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBe(1);
  expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
  expect(doc.undo.peekUndoLabel()).toBe(label);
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
  expect(Y.encodeStateVector(f.replica()!)).toEqual(
    Y.encodeStateVector(doc.ydoc),
  );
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
    const unavailable = Object.assign(new Error('down'), {
      code: 'UNAVAILABLE',
    });
    f.host.pushEditorUpdate.mockImplementationOnce(async () => {
      throw unavailable;
    });
    addRect(doc);
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(['in-sync', 'recovering']);
    const push = f.host.pushEditorUpdate.getMockImplementation()!;
    f.host.pushEditorUpdate.mockImplementationOnce(async (...args) => {
      f.emit({
        kind: 'update',
        documentId: doc.id,
        update: new Uint8Array([0]),
      });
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
  expect(Y.encodeStateVector(f.replica()!)).toEqual(
    Y.encodeStateVector(doc.ydoc),
  );
});

it('detach drains queued editor pushes and accepted agent delivery before acknowledging close', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  let acknowledge!: () => void;
  f.host.closeDocument.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
  });
  addRect(doc);
  const closing = detach();
  let closed = false;
  void Promise.resolve(closing).then(() => {
    closed = true;
  });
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
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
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
  oldListener({
    kind: 'update',
    documentId: doc.id,
    update: Y.encodeStateAsUpdate(late),
  });
  expect(doc.ydoc.getMap('late').get('value')).toBeUndefined();
  expect(replacement.ydoc.getMap('late').get('value')).toBeUndefined();
  await detachReplacement();
});

it('hands the opening records and the edits since to a cold helper without another capture', async () => {
  const { host, replica } = fakeHost();
  const opened = doc.captureSnapshot().update;
  const later: Uint8Array[] = [];
  doc.ydoc.on('update', (update: Uint8Array) => later.push(update));
  addRect(doc);
  addRect(doc);
  const capture = vi.spyOn(doc, 'captureSnapshot');
  const take = vi.fn(() => [opened, ...later]);
  Object.assign(doc, { takeOpeningRecords: take });
  const detach = attachLocalAgentDocument(doc, host);
  try {
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(host.openDocument).toHaveBeenCalledTimes(1);
    expect(host.openDocument.mock.calls[0]?.[1]).toBe(opened);
    expect(host.openDocument.mock.calls[0]?.[3]?.updates).toEqual(later);
    expect(take).toHaveBeenCalledTimes(1);
    expect(Y.encodeStateVector(replica()!)).toEqual(
      Y.encodeStateVector(doc.ydoc),
    );
  } finally {
    await detach();
  }
});

/** A copy nobody asked for, waiting for the moment the test chooses. */
function preparedLater(host: LocalAgentHost) {
  let begin: (() => void) | undefined;
  const statuses: string[] = [];
  const bridge = attachLocalAgentDocument(doc, host, {
    prepareOnly: true,
    prepareWhen: (start) => {
      begin = start;
      return () => (begin = undefined);
    },
    onStatus: (status) => statuses.push(status),
  });
  return { bridge, statuses, begin: () => begin?.(), waiting: () => !!begin };
}

it('asks nothing of the helper before its moment, then copies the document as it is by then', async () => {
  const f = fakeHost();
  const capture = vi.spyOn(doc, 'captureSnapshot');
  const later = preparedLater(f.host);
  addRect(doc);
  await flush();
  expect(f.calls).toEqual([]);
  expect(capture).not.toHaveBeenCalled();
  later.begin();
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  expect(f.host.openDocument.mock.calls[0]?.[3]).toEqual({ unused: true });
  expect(Y.encodeStateVector(f.replica()!)).toEqual(
    Y.encodeStateVector(doc.ydoc),
  );
  expect(later.statuses).toEqual(['in-sync']);
  addRect(doc);
  await flush();
  expect(f.calls.at(-1)).toBe(`push:${doc.id}`);
  await later.bridge();
});

it('starts a waiting copy at once when somebody waits for it, and only once', async () => {
  const f = fakeHost();
  const later = preparedLater(f.host);
  later.bridge.use();
  later.bridge.start();
  expect(later.waiting()).toBe(false);
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  expect(f.host.openDocument.mock.calls[0]?.[3]).toBeUndefined();
  later.bridge.start();
  await flush();
  expect(f.calls).toHaveLength(2);
  await later.bridge();
});

it('keeps a copy somebody relies on waiting for its moment, and opens it as used', async () => {
  const f = fakeHost();
  const later = preparedLater(f.host);
  later.bridge.use();
  await flush();
  expect(f.calls).toEqual([]);
  later.begin();
  await flush();
  expect(f.calls).toEqual([`sync:${doc.id}`, `open:${doc.id}`]);
  expect(f.host.openDocument.mock.calls[0]?.[3]).toBeUndefined();
  await later.bridge();
  expect(f.calls.at(-1)).toBe(`close:${doc.id}`);
});

it.each(['nobody', 'the AI panel'] as const)(
  'leaves the helper alone when the file closes before the copy started, relied on by %s',
  async (user) => {
    const f = fakeHost();
    const later = preparedLater(f.host);
    if (user === 'the AI panel') later.bridge.use();
    await later.bridge();
    expect(later.waiting()).toBe(false);
    later.bridge.start();
    await flush();
    expect(f.calls).toEqual([]);
    expect(f.listening()).toBe(false);
  },
);
